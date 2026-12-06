# Cycle 11 — Vetting decisions: a town that follows the seasons, a garden you can read, faster merge checks, joining from a shared address

Date: 2026-12-06. Base: `9b85599` on `ccr-f9fce3a0-enahy8` ("Merge branch 'cycle10-qa'"), which holds all of cycle 10
(TS, MQ, MM, SL, SD) and the cycle 10 combined QA (test fixes, probes, docs; no product change). The proposals
(`cycle-11-proposals.md`) were written on `e9ee50a`, **before** cycle 10 QA reported. Every candidate below was
re-checked against `9b85599`, against the QA results in README "Testing" (*Cycle 10 tree*) and "Not verified"
(*Cycle 10 (QA notes)*), and against the code each brief relies on. This was a read-only pass: nothing was built,
tested or launched. The file is written to be read cold: a builder needs nothing else apart from the code.

**Decision authority.** As in cycle 10: the owner delegated the decisions to the committees and has not answered
the cycle 11 owner questions. They are settled here as reversible defaults (section 8 and section 10), each marked
*reversible committee call, owner may overturn*, each with the one switch, constant or step that reverts it.

Checked:
- `docs/ideas/{README,backlog,cycle-10-decisions,cycle-11-proposals}.md`, README "Testing" (Cycle 10 tree) and
  "Not verified / known limitations" (Cycle 10 QA notes), `docs/DEPLOY.md` ("Before you start", "After it is live"),
  `package.json`, `vitest.config.ts` (tests only under `shared/`, `server/`, `client/`);
- server: `http/addressLimits.ts` (`takeMatchmake` l.53-57, the 429 body l.78), `moderation/rateLimit.ts` (`take`
  l.12-26: a bucket is spent only when it grants), `garden/index.ts` (`PIECE_CLEARANCE` l.70, `GROW_TICK_MS` l.74,
  `DAY_CHECK_MS` 1 s l.76, the start-up `covered()` l.401-415, `tick()` l.590), `env.ts` (`GARDEN_DAY_MS_MIN` l.176),
  `services.ts` (`createGarden` l.121), `building/index.ts` (`onChange` l.204), `test/joinLimits.test.ts`
  (l.196-219 pins "the 60-per-minute bucket is still taken on every POST"), `test/garden.test.ts` (l.604-619, the
  `GARDEN_DAY_MS` minimum);
- client: `net/connection.ts` (`isTransient` l.65-70, `REJOIN_BACKOFF` l.72, the fresh-join loop l.202-210, the
  health-probe shortcut in `scheduleRejoin` l.245-260), the installed `@colyseus/sdk` 0.18.10 (`src/Client.ts`
  l.444-449 turns the HTTP `ServerError`, which carries the response headers, into a `MatchMakeError(message, code)`
  **without** them), `world/geom.ts` (`AddOpts` l.169, `GeoBuilder.add` l.250: one `rnd()` per call for jitter,
  `build()` merges in insertion order), `world/Architecture.tsx` (one `GeoBuilder` per chunk key, interior chunks
  `int_…` l.28-45), `world/arch/kit.ts` (`flowerBox` l.197-207: petals in the `solid` bucket; `shrub` l.521-533 with
  petal spheres; `flowerPatch` l.536-545: everything in `plant`), `world/arch/{decor,buildings,walkin,props,dressing,
  furniture}.ts` (every caller), `world/seasonLook.ts` (`MASK` l.172, `TemplateKind` l.175, `recolourTemplate`
  l.428, `registerSeasonTemplate` l.550, `SEASON_CHUNK_MS` l.560, `seasonLookFrame` l.582), `world/Garden.tsx`
  (`PLANT_SCALE` l.54, beds at the station spot l.70-76, four `InstancedMesh`es on `barkMaterial`),
  `build/BuildLayer.tsx` (one `InstancedMesh` per kind, variant and bucket; no phase input), `build/meshes.ts`
  (`planter` l.331-341, `templateFor` cached per kind and variant l.374), `ui/{TodayCard,Hud,promptSlot,
  CustomizationScreen}.tsx/ts`, `ui/panels/MapPanel.tsx` (`placeLabels` l.173, l.196);
- shared: `building/catalog.ts` (`PIECE_KINDS` ends at `'snowman'` l.82; `curtains` l.392 already uses
  `mount.windowOnly`), `building/geometry.ts` (`mountWall` l.99-101: `windowOnly` refuses any wall that is not a
  window wall, doors included), `building/protected.ts` (`INTERACTABLE_MARGINS` and the Brief G rule l.60-81,
  `NATURE_MARGINS` l.101), `activities.ts` (garden stations: plots radius 1.1, box 1.6), `test/seasonalPieces.test.ts`
  (l.74-86: first 57 kinds pinned, `slice(57)` equals the five 08w kinds);
- scripts: `e2e-all.mjs` (**48** suites in `SUITES`, `--jobs N`, the port-collision check l.163-191),
  `e2e-seedhouse.mjs` (`within()` / `nextDay()` l.165-175, check 2's seven-day loop l.496-555 with `within(55)`),
  `e2e-leftovers.mjs` (check 4's torso sampler l.195-210), `perf-baseline.mjs` (already records `local` and `camera`
  per view and checks "the player stood at the same spawn point", l.426, l.519-520), `qa-probes-10.mjs` (`sj`
  l.851-916, its own copy of the client backoff), every port default in `scripts/` and `package.json` (taken:
  2601-2726 as listed in cycle 10, 2730, 2732, 2740, 2742, 2750, 2752; **2760-2769 free**).

Sizes are for one builder: **S ≤ 1.5 builder-days, M 2-4.** Each brief has at most one new browser suite of ≤ 5
checks (desktop + Pixel 7 touch through `launchBrowser`). Builders run only typecheck, unit tests, their own suite
(twice in a row) and what their acceptance names; one browser suite at a time per builder (wave schedule, 1.2).

**No migration in the whole cycle** (#8 stays free). Nothing in this cycle stores anything new at all, except
what already exists in `world_kv`.

---

## 1. Summary

| Slot | Code | Name | Size (days) | Wave | Port | Can start | Must wait for |
|---|---|---|---|---|---|---|---|
| 1 | **JR** | Joining from a shared address: the server spends the minute only on a seat, the client waits its turn | S (1) | 1 | 2764 (+2765), its repro only; no new suite | now | — |
| 2 | **ST** | Shorter merge checks: a faster seed house suite, an affected-suites gate, the cycle 10 flakes, the perf view printed | M (2.5) | 1 | none (steadies existing suites) | now | — |
| 3 | **PO** | Phone overlays that leave you (and the way west) visible; no banner over a toast | S (1.5) | 1 | 2763 `e2e:overlays` | now | merges after ST (shared `e2e-all.mjs` / suite map) |
| 4 | **TQ** | The town through the seasons: beds, cart, window boxes (interface commit TQ-0) | M (2.5) | 1 (code) → 2 (suite) | 2760 `e2e:townseasons` | now; **TQ-0 by day 0.5** | suite after ST merges |
| 5 | **GT** | Garden you can read: bigger seeds and sprouts, beds you stand in front of (resized) | S (1.5) | 1 (code) → 2 (suite) | 2762 `e2e:gardenlook` | now | suite after ST merges; merges after ST |
| 6 | **SG** | Garden pieces for spring: flower bed, window box; planters rest in winter | M (2.5) | 1 (code, on TQ-0) → 2 (suite) | 2761 `e2e:springgarden` | when TQ-0 is on the integration branch | TQ-0; merges after TQ |

**Total ≈ 11.5 builder-days** (target 10-12). If capacity is short, PO goes first (it stays first filler), then
TQ's paving item. **One interface commit: TQ-0** (section 4.1), landed by the TQ builder and merged alone by the
orchestrator. Every builder merges the integration branch into theirs before finishing and re-runs typecheck, unit
tests and their suite after that merge. A later slot may merge before an earlier one **only** if the two share no
file in section 6 and the orchestrator says so (JR shares none with ST; PO, TQ, GT and SG all share `e2e-all.mjs`
and the suite map with ST, so they never merge before ST).

### 1.1 Decisions on all eight candidates

| Code | Decision | Reason (one line; details in sections 2, 5 and 9) |
|---|---|---|
| **TQ** | **approved**, slot 4 | The spawn view shows summer flowers in snow for ten more weeks. Client-only colour values on TW's machinery; zero programs and calls (R1). Committee's plan kept, with three corrections: shrub petals are tagged too, interior chunks are never recoloured, the recolour walks only the tagged ranges. |
| **GT** | **approved, resized** (2 → 1.5), slot 5 | Cycle 10 QA confirmed the readability defect (seed ≈ 3 px, sprout 7-10 px on a phone). **Live covered plots dropped**: QA showed a plot cannot be covered through the game (90,240 placements, nearest accepted footprint 2.2 m against a 1.0 m clearance). **Land back parked** (R2): the Brief G rule the committee cited gives at most 0.38 m for a plot, below the garden's own 1.0 m clearance. |
| **ST** | **approved, reshaped**, slot 2 | Full `e2e:all` took 4h12 and 3h10 in cycle 10 QA. Keeps the seed house speed-up and the fail-closed `--affected` gate (R4); **takes PB's remainder** (R5) and the two cycle 10 test flakes; the `--jobs 2` re-measurement moves to the combined QA, which runs the full pass anyway. |
| **SG** | **approved, resized** (3 → 2.5), slot 6 | First in line since cycle 10 (R5 then). The window box needs **no new mount rule**: `mount.windowOnly` exists (`curtains`). The planter rest needs **no re-grouping**: build pieces are instanced per kind and variant, so the template's colours change in place (R3). |
| **PO** | **approved**, slot 3 | Twice parked as filler; cycle 10 QA adds that the arrival card covers the way west from the spawn at 390x844 (taps towards the Seed House land on it). Cheap, phone-first, the owner's device class. |
| **PB** | **folded into ST** (not a brief) | Cycle 10 QA did not reproduce the two states in 23+ measurements; a garden-centred view reproduces the "reduced" shape. What is left is to print the view (camera focus, player position) and fail on a different view (R5). |
| **AL** | **parked** to cycle 12 | Its record is only honest from MQ's override log going live; cycles 09-10 are not deployed. Unchanged from the committee. |
| **SI** | **parked** (not this cycle; reversible default, section 10) | Stage 1 has had no real player; opening House 4 changes both level-0 movement fixtures. |

### 1.2 Decisions on the cycle 10 QA findings (QA reported after the committee)

| # | Finding (cycle 10 QA) | Decision |
|---|---|---|
| Q1 | 30 players from one address: 19 got in, 11 gave up at ~17 s; refused retries spend the per-minute bucket too; the client ignores Retry-After | **New brief JR, slot 1** (R6). The server takes the per-minute token only when the burst bucket grants (refusals spend nothing); the client recognises a 429 and keeps waiting its turn with jitter for up to 90 s. `matchmakeBurst` stays 10. The committee's "keep 10 until a real report" stands for the **config**; the measurement is the report that the **retry behaviour** must change. |
| Q2 | Covering a garden plot through the game is impossible | **GT's "live covered plots" item is dropped** (no premise). The start-up check stays as it is (it covers pieces placed before SD or by admin seeding). No server edit in GT. |
| Q3 | Seeds ~3 px, sprouts 7-10 px on a phone; House 4's roof hides the beds at camera turns 1-2 of 4; the arrival card covers the way west at 390x844 | Plant sizes: **GT** (minimum projected sizes, section 5). Roof: **GT measures and reports** beds' visibility at all four turns; no roof-fade or cutaway change this cycle (R7). Arrival card: **PO**. |
| Q4 | Perf two-state not reproduced in 23+ measurements; likeliest cause a camera or player elsewhere; QA already added `info()` / `breakdown()` and a garden view | **PB is not a brief**; its remainder (≈ 0.25 day) goes into ST: print camera focus and player position per view, and fail a run whose default view is not where the reference's was (R5). |
| Q5 | Flakes: `e2e:leftovers` 4 (torso colour between shots), `e2e:seedhouse` 2 (tap picks the player on the plot); admin Gazette compile adds an issue per call | Both flakes: **ST** (test side; it owns both scripts this cycle). The Gazette compile: **parked as filler** (admin-only, low; spec in section 9). |
| Q6 | Full `e2e:all` took 4h12 and 3h10 on this 4-CPU machine | **ST**: the `--affected` gate for merges (R4); the deploy candidate still needs the full pass, which the combined QA runs once at `--jobs 1` and once at `--jobs 2` (section 7) to decide the README's recommendation with today's 48 + 4 suites. |

### 1.3 Build schedule (waves; 4 CPUs, at most 2-3 browser-heavy workers at once)

| Wave | Starts | Workers | Browser-heavy at once | Notes |
|---|---|---|---|---|
| **1** | day 0 | **ST** (browser-heavy: `e2e:seedhouse` ×3, `e2e:leftovers` ×5, `perf:baseline`), **PO** (re-shoot, then its suite), **JR** (server + client code and unit tests; one `qa-probes-10 --only sj` run at the end), **TQ** (TQ-0 in its first half day, then tags, registration, tables, unit tests; **no browser**), **GT** (client code, unit tests; **no browser**), **SG** from TQ-0 (~day 0.5: catalog, meshes, recolour, unit tests; **no browser**) | 2 (ST, PO); JR's probe only while PO is not running a suite (never 3 Chromium-driving processes from wave 1) | JR finishes about day 1 and merges first. ST's repeated runs want the natural load of the others (that is where the flakes show). |
| **2** | when ST merges (about day 2.5) | **TQ** (suite, screenshots, perf runs), **GT** (suite, screenshots), **SG** (suite, screenshots), PO finishing its merge | at most 3 Chromium-driving processes, staggered: no two screenshot sessions at once | Each merges the integration branch (with ST's suite map) first and adds its own `SUITES` line and map entry. |
| **QA** | after SG merges | combined QA (section 7) | 1 suite at a time (2 during the `--jobs 2` pass) | No builder running. |

Calendar: JR about day 1, ST and PO about day 2.5-3, TQ and GT about day 3.5-4, SG about day 4-5; the cycle can be
merged around 12-14 December and pass QA before the holidays, well ahead of 15 February (snowdrops).

### 1.4 Where this overrules or resizes the committee, and why

- **JR enters (1 day).** Not in the committee's slate (it was its "first filler"). Cycle 10 QA measured the failure
  the committee only predicted: 11 of 30 gave up. Placed at slot 1 because it shares no file with any other brief and
  a deploy to a school or a carrier NAT is the one case where players simply cannot get in.
- **GT resized 2 → 1.5.** Live covered plots out (QA: impossible through the game); land back out (R2, the cited rule
  does not give what the committee expected). In: QA's plant-size numbers as acceptance, the roof measured.
- **ST reshaped, size kept at 2.5.** PB folds in at 0.25 instead of 1 (QA did the diagnosis); the two cycle 10
  flakes join (0.5); the `--jobs 2` re-measurement (0.5 and a two-hour two-browser run in the middle of wave 1) moves
  to the combined QA.
- **SG resized 3 → 2.5**, plan changed: no `validate.ts` rule (the window box uses `mount.windowOnly`), no
  `BuildLayer` re-grouping (templates are recoloured in place, as TQ does for the town).
- **TQ-0 grows** from `bloomLook.ts` alone to `bloomLook.ts` + the `tag` option in `geom.ts`, because SG tags its
  own petals with the same mechanism (one recolour model for town and pieces).
- **Merge order** JR → ST → PO → TQ → GT → SG (committee: ST → PO → TQ → GT → SG), JR added first.
- **Ports** from a fresh range 2760-2769 (the committee proposed 2727-2735, reserved in cycle 10 for follow-ups and
  close to the cycle 10 suites; a fresh block keeps the cycles apart).

---

## 2. What changed since the proposals (item by item)

Marks: **needed** = as proposed; **done** = already in the tree; **changed** = still needed but the brief differs;
**dropped**; **new** = found by cycle 10 QA or by this vetting; **wrong** = a code claim in the proposals that does
not hold at `9b85599`.

### Cycle 10 QA facts the committee did not have (merged at `9b85599`)
| Fact | Source | Affects |
|---|---|---|
| 30 joins from one address: 19 in (last 18.3 s), 11 gave up at 16.8-17.9 s; 119 POSTs in the first minute spent the 60-per-minute bucket | README Not verified, Cycle 10 (QA notes), *Shared address*; backlog row; `qa-probes-10 --only sj` | JR (new) |
| A covered plot cannot be made through the game (nearest accepted footprint 2.2 m; clearance 1.0 m) | same, *Covering a plot* | GT: live covered plots **dropped** |
| Seed ≈ 3 px (2 px landscape), sprout 7-10 px, bud 12-18 px on a phone; the roof hides the beds at turns 1-2; the arrival card covers the way west | same, *Phones*; `qa-phone-10.mjs` | GT, PO |
| Perf two-state not reproduced (23+ runs); garden-centred view = the reduced shape (phone 44 / 471, safe 34 / 218) | same, *Perf two-state result* | PB → ST (R5) |
| `leftovers` 4 failed 2 of 3 plain runs at load 3-4; `seedhouse` 2-3 failed once (tap picked A standing on the plot) | README Testing, Cycle 10 tree | ST |
| Each explicit admin Gazette compile adds an issue | QA notes, MM-5 | parked filler |
| Full passes 4h12 (defaults) and 3h10 (forced deep winter), 48 suites | README Testing, Cycle 10 tree | ST, section 7 |
| Phone 548 / safe 322 calls, 48 / 38 programs in all six phases; rain +1 program +1 call on phone | README Testing, Cycle 10 tree | baseline unchanged (rule 8) |

### Code claims in the proposals, re-checked
| Claim | Mark | Evidence |
|---|---|---|
| `e2e-all.mjs` has 46 suites | **wrong** | 48 in `SUITES` at `9b85599` (README "Cycle 10 tree" says the same); plus `player`, `ui`, `perf` opt-in. |
| `takeMatchmake` takes both buckets on every POST; `RateLimiter.take` spends only on a grant | **needed** (confirmed) | `addressLimits.ts` l.53-57 (the comment calls it deliberate: "a client that keeps hammering does not save up"); `rateLimit.ts` l.21-25. |
| The client can honour `Retry-After` | **wrong as stated** | `@colyseus/sdk` 0.18.10 `Client.ts` l.444-449 re-throws the HTTP error as `MatchMakeError(message, code)` and drops the headers; and in dev the page is cross-origin, where `Retry-After` is not a CORS-readable header. The wait must travel in the error text (R6). |
| The fresh join retries 5 times on 0.4 / 1 / 2 / 4 / 8 s | **needed** (confirmed) | `connection.ts` l.202-210; and `scheduleRejoin`'s health probe (l.245-260) cuts any long rejoin wait short as soon as `/api/health` answers, which it always does during a 429 surge — **new**, JR must skip that shortcut after a 429. |
| TQ: petals and leaves in `flowerBox` / `flowerPatch`; "the other callers change nothing" | **changed** | `flowerBox`'s petals are in the `solid` bucket, its leaves in `plant`; `shrub(…, flowers)` (kit.ts l.521-533) also draws petal spheres (front gardens, props) and was not named. `furniture.ts` calls `shrub` for indoor pots, built into interior chunks (`int_…`), which TQ must not recolour. |
| TQ: a tag must not consume randomness | **needed** (confirmed) | `GeoBuilder.add` takes one `rnd()` per call for jitter (geom.ts l.257); a tag is a field in `AddOpts`, read after it, no extra call. |
| GT: the land margin "under the cycle 04 Brief G rule … expected ≈ 1.3-1.4 m" | **wrong** | The rule is `margin + MARGIN_USE_CLEARANCE (0.72) ≤ radius` (`protected.ts` l.60-69): plots (1.1 m) ≤ 0.38 m, the box (1.6 m) ≤ 0.88 m, both **below** the garden's 1.0 m `PIECE_CLEARANCE`, so a rule-abiding margin would let pieces cover plots; 1.3-1.4 m breaks the rule. R2. |
| GT: a long piece may pass between the point samples | **dropped** | QA's 90,240-placement search: nothing accepted within 2.2 m of a station. |
| SG: the window box needs a new mount band in `validate.ts` | **wrong** | `mount.windowOnly` exists (`catalog.ts` l.103, used by `curtains`); `mountWall` (`geometry.ts` l.99) refuses every non-window wall, door walls included. SG needs a catalog entry, not a rule. |
| SG: `BuildLayer` must re-group three kinds on a stage change | **wrong (unnecessary)** | Pieces are one `InstancedMesh` per (kind, variant, bucket) on a cached template (`templateFor`, meshes.ts l.374-377): changing a template's colour attribute changes every instance, no re-group, no new call. |
| ST: the seed house suite sleeps through one-minute days | **needed** (confirmed) | `GARDEN_DAY_MS_MIN = 60_000`; `within(55)` / `nextDay()` built for a 60 s day; the garden's day turn is checked from the room tick every 1 s (`DAY_CHECK_MS`), so shorter days work server-side. |
| PB: record camera / player per view | **changed** | `perf-baseline.mjs` already records `local` and `camera` per view and checks the spawn (l.426, l.519-520). What is missing is printing them and comparing the camera focus with the reference. |
| PO: map gathering labels already use `placeLabels` | **needed** (confirmed) | `MapPanel.tsx` l.196. PO re-shoots first. |
| Free ports 2727-2729, 2733-2739 | true, **not used** | Fresh block 2760-2769 instead (R12). |

---

## 3. Binding rules (every brief; restated briefly, they still bind)

1. **No secrets in the client.** Nothing from `SESSION_SECRET`, `ADMIN_TOKEN` or a database credential reaches a
   browser, a bundle, a client frame or a log line a client can read.
2. **Server authority.** Seat admission, the season phase, garden state: decided by the server. JR's client only
   waits; the server alone decides who gets a seat.
3. **Rate limits on anything new, with `noteRateLimited`.** No brief adds a C2S message or a route this cycle; if one
   becomes necessary, stop and report. Every rate-limit refusal on an existing message keeps calling
   `moderation.noteRateLimited(ctx, sid, action)`.
4. **Real multiplayer only; no simulated activity.** No keepers that water, no seeded plants or pieces in production,
   no fake counts.
5. **No migration and no persistence schema change.** No edit to `server/src/persistence/*`. Nothing new is stored;
   anything that ever needs storage uses `world_kv` through the existing methods. If a builder finds otherwise, stop
   and report.
6. **No paid or new external service.** Scaling the machine is the owner's.
7. **Privacy.** No profile id, planter, waterer or address in any frame to another client; JR's error text carries
   a number of seconds only.
8. **Phones and the perf baseline.** On tiers `phone` and `safe`: no new shader program, no new real-time light,
   nothing new compiled, uploaded or drawn in the world's first frame. **Baseline (cycle 10 R16, re-confirmed by
   cycle 10 QA in every phase):** programs **48 phone / 38 safe**, draw calls **548 / 322** in the default view;
   `--weather rain:1` on phone **49 / 549**, on safe unchanged. `npm run perf:baseline` (default) must still match
   the committed reference. Every moved or new on-screen element is checked with `elementFromPoint` at 390×844 and
   844×390 against the joystick, action, jump and camera buttons, the toasts, the top bar and the bottom nav.
9. **Never touch (all briefs):** `server/src/rooms/*`, `server/src/persistence/*`, `server/src/moderation/*`,
   `server/src/activities/*`, `shared/src/{collision,levels,jump}.ts`, `shared/src/world/*`, every movement fixture
   (`shared/test/fixtures/*`, `server/test/fixtures/*`), `client/src/player/*`, `fly.toml`, `Dockerfile`.
   `shared/src/building/*` only by SG under R3 (`catalog.ts` only). `client/src/world/*` only by TQ (its files) and GT
   (`Garden.tsx`). `scripts/lib/*` and `scripts/e2e-all.mjs` only by ST (others: one `SUITES` line and one map entry
   each, after ST merges).
10. **Never skip, disable, loosen or silently retry a test to get green.** A timeout raised needs a measured reason
    in a comment; a re-pin is allowed only for the pins named in the brief, extended or moved, never deleted.
11. **Commits:** local only, on your own branch or worktree; never push, never open a PR; end each message with the
    attribution lines from your own session instructions. No model identifiers in repository files.
12. **When blocked:** stop and report (what, where, what you tried). Never edit a file outside your list without an
    orchestrator ruling.
13. **Desktop and phone.** Every player-visible change is checked on desktop (1440×900) and Pixel 7 touch.

---

## 4. Shared interface (binding)

Names, types and places below may not change without an orchestrator ruling. Append-only everywhere.

### 4.1 Interface commit TQ-0 (TQ lands it; orchestrator merges it alone)

The TQ builder's **first commit**, by about day 0.5, containing only:

```ts
// client/src/world/bloomLook.ts (new; pure, no three.js import beyond types)
export type BloomStage = 'bare' | 'snowdrop' | 'crocus' | 'daffodil' | 'tulip' | 'summer' | 'aster';
/** Reversible owner-taste default (section 10, D2): 'summer' restores today's town and pieces bit for bit. */
export const TOWN_BLOOMS: 'seasonal' | 'summer' = 'seasonal';
/** deep_winter → bare; late_winter → snowdrop; early_spring → crocus (progress < 0.5) / daffodil; spring → tulip;
 *  summer → summer; autumn → aster; null phase or TOWN_BLOOMS === 'summer' → summer. */
export function bloomStage(phase: SeasonPhase | null, progress: number, mode?: 'seasonal' | 'summer'): BloomStage;
export interface BloomPalette {
  /** Petal colours for this stage (linear-free sRGB hex); 'summer' → null (keep the baked colours). */
  petals: readonly string[] | null;
  /** The share of petals drawn as berries in 'bare' (deterministic by index), and their colour. */
  berry: { share: number; colour: string } | null;
  /** Petals of ground beds in 'bare' (mulch) — boxes and the cart keep evergreen sprigs instead. */
  bedPetal: string | null;
  /** Multiplier for tagged leaves (darker in winter); identity in summer. */
  leaf: { r: number; g: number; b: number };
}
export function bloomPalette(stage: BloomStage): BloomPalette;
export type BloomTag = 'bloom' | 'bedBloom' | 'bloomLeaf';

// client/src/world/geom.ts (append-only)
export interface AddOpts { /* …existing… */ /** TQ-0: mark this part's vertices; consumes no randomness. */ tag?: BloomTag }
export class GeoBuilder {
  /** TQ-0: after build(), per bucket, the merged vertex ranges added with each tag, in insertion order. */
  readonly tagged: Map<string, { tag: BloomTag; start: number; count: number }[]>;
}
```

Plus `client/test/bloomLook.test.ts` (every phase → stage, palette shape, `'summer'` → null petals) and a
`client/test/geomTag.test.ts` case: a builder with and without tags yields identical positions and colours and the
same `random()` sequence afterwards. **Gate for TQ-0:** typecheck and `npm test` green; no other file. The
orchestrator merges it into the integration branch on its own; **SG starts from that integration commit**. After
TQ-0, `geom.ts` is frozen for the cycle; `bloomLook.ts` may only gain members (TQ, append-only), and SG re-runs its
tests on each such merge.

### 4.2 JR's shared helper

```ts
// shared/src/joinRetry.ts (new; exported from shared/src/index.ts, one line)
/** The wait the server named in a matchmake 429 ("…; try again in N s"), in ms, else null. */
export function joinRetryAfterMs(message: string): number | null;
/** Client wait before join attempt `attempt` (0-based) after a 429: max(named wait, 2 s) × (1 + rand × 1.5),
 *  capped at 15 s; pure, `rand` injected. */
export function joinRetryDelayMs(attempt: number, namedMs: number | null, rand: number): number;
/** Total time a page keeps trying after 429s before it shows the error with "Try again". */
export const JOIN_429_BUDGET_MS = 90_000;
```

`scripts/qa-probes-10.mjs` `sj` imports these from `@elsewhere/shared` (as it imports `CONFIG`), so the probe
models exactly what the page does.

### 4.3 Config and environment

- **No `CONFIG` change.** `matchmake` (60, 1/s) and `matchmakeBurst` (10, 0.5/s) unchanged (R6).
- `server/src/env.ts`: `GARDEN_DAY_MS_MIN` 60,000 → **20,000** (ST; R4). Default, warning in production and every
  other variable unchanged.

### 4.4 Suites and ports (new suites only; fresh block 2760-2769)

Taken at `9b85599`: 2601, 2604, 2620, 2631, 2633-2636, 2641-2644, 2671-2678, 2691-2726 (2713 = `WEATHER_PORT + 10`,
2724 resync proxy), 2730, 2732, 2740, 2742, 2750 (+2751), 2752. Assigned:

| Suite / script | Brief | Port env, default | Notes |
|---|---|---|---|
| `e2e:townseasons` | TQ | `TOWNSEASONS_PORT` 2760 | admin phase override |
| `e2e:springgarden` | SG | `SPRINGGARDEN_PORT` 2761 | admin phase override |
| `e2e:gardenlook` | GT | `GARDENLOOK_PORT` 2762 | `GARDEN_DAY_MS` at ST's minimum |
| `e2e:overlays` | PO | `OVERLAYS_PORT` 2763 | |
| `qa-probes-10 --only sj` (repro, no new suite) | JR | `QA_PROBE_PORT=2764` (uses 2765 too) | never on 2750 while QA could run |
| `qa-probes-11.mjs` / `qa-phone-11.mjs` | combined QA | `QA_PROBE_PORT` 2766 (+2767), `QA_PHONE_PORT` 2768 | |
| reserved | follow-ups | 2769 | |

`package.json` and `scripts/e2e-all.mjs`: one line each, after `memory`, in port order (TQ 2760, SG 2761, GT 2762,
PO 2763), `ifExists: true`; and one entry each in ST's suite map (R4). Keep every line on conflict.

---

## 5. Briefs

### Brief JR — Joining from a shared address (S, 1; slot 1, wave 1)

**Goal.** Thirty people behind one address (a class, a café, a carrier NAT) who open the game in the same few
seconds all get in within about a minute, instead of a third giving up after 17 s; a refused join attempt no longer
uses up the address's per-minute allowance.

**Rulings (JR; R6).**
- **Server** (`server/src/http/addressLimits.ts` `takeMatchmake`): take `matchmakeBurst` **first**; if it refuses,
  return its wait and **do not touch** `matchmake`; only when the burst grants, take `matchmake` (a refusal there
  returns its wait; the burst token is then spent, acceptable: it only happens after 60 seats in a minute). Header
  comment rewritten to say so. The 429 body's text becomes
  `rate_limited: too many join attempts from this address; try again in N s` with N = the `Retry-After` value (the
  header stays). Status, JSON shape, CORS headers unchanged. Nothing else in the file.
- **Shared** (4.2): `joinRetryAfterMs`, `joinRetryDelayMs`, `JOIN_429_BUDGET_MS`.
- **Client** (`client/src/net/connection.ts`): a join failure whose `MatchMakeError.code === 429` **or** whose message
  matches `/^rate_limited: too many join attempts/` is "busy", not "transient": the fresh-join loop waits
  `joinRetryDelayMs(attempt, joinRetryAfterMs(message), Math.random())` and keeps trying until
  `JOIN_429_BUDGET_MS` has passed since the first 429, then shows the error as today. A 429 on a **rejoin** uses the
  same delay in `scheduleRejoin` and **skips the health-probe shortcut** (the server is healthy; it is the seat guard
  that said wait). Every other failure keeps exactly today's schedule (`REJOIN_BACKOFF`, 5 fresh retries, the
  probe). While waiting, the connection state stays `connecting` / `reconnecting` with the message `busy` (no UI
  file edit; whatever the HUD shows for those states today is enough).
- **No config change**: burst stays 10, refill 0.5/s; the per-minute bucket stays 60/min (now effectively a backstop:
  the burst grants at most 40 a minute).

**Files the builder may edit.** `server/src/http/addressLimits.ts`, new `shared/src/joinRetry.ts`,
`shared/src/index.ts` (one export line), `client/src/net/connection.ts`, `server/test/joinLimits.test.ts`, new
`shared/test/joinRetry.test.ts`, `client/test/netRejoin.test.ts` (new cases), `scripts/qa-probes-10.mjs` (the `sj`
section only: import the shared helpers instead of its own `CLIENT_BACKOFF`), README (env table note on
`COLYSEUS_SEAT_RESERVATION_TIME`'s row: the new order; "Not verified": behind the real Fly proxy still untried).
**Forbidden:** `shared/src/config.ts`, `server/src/moderation/*` (no new `RateLimiter` method is needed), `server/src/rooms/*`
(the `auth` bucket and its text in `WorldRoom.ts` stay), `client/src/ui/*`, every other script.

**Test pins that may be re-pinned (named).** `server/test/joinLimits.test.ts` "the 60-per-minute bucket is still
taken on every POST…" (l.196-219): its title and the `spentAt10s` expectation invert (refused POSTs leave the
per-minute bucket untouched); its count bounds and the `loose` rule part stay as they are. No other pin.

**Hard constraints (each with a test).**
1. 30 POSTs in one second from one address: exactly 10 seats, 20 × 429 with `Retry-After` (as today, e2e:seats check 1).
2. A refused POST spends no `matchmake` token; at most 10 + 0.5/s seats per address ever.
3. A non-429 failure (network error, 5xx, `protocol_mismatch`, `banned`) behaves exactly as today
   (`client/test/updateDecision.test.ts` "a network error on a rejoin keeps the REJOIN_BACKOFF schedule" unchanged).
4. The 429 text holds only a number of seconds (no address, key or bucket name).

**Acceptance.**
1. Unit: constraints 1-4; `joinRetryDelayMs` bounds (≥ named wait, ≥ 2 s, ≤ 15 s, jitter within ×1-×2.5);
   `joinRetryAfterMs` on the new text, the old text (null) and junk; the client loop with a fake `Client` returning
   429 ten times then success: joined, no error shown, total wait < 90 s; with 429 forever: error after ≥ 90 s.
2. `QA_PROBE_PORT=2764 node scripts/qa-probes-10.mjs --only sj` twice: **SJ-1 30/30 in** with the last in ≤ 60 s,
   and the POST right after answers 200 or a 429 whose `Retry-After` ≤ 2 s (the burst, not the minute); **SJ-2** the
   real page connected.
3. `npm run e2e:seats` twice (5/5), `npm run e2e:update`, `npm run e2e:resync`, `smoke-two-clients` once each;
   `scripts/load-clients.mts` 40 bots `--spread-addresses` with a restart mid-run: `rejoined 40/40`, 0 corrections.
   `QA_PROBE_PORT=2764 node scripts/qa-probes-08.mjs --only ip` still holds.

**Out of scope.** A higher burst (rejected, section 9); per-address limits on `auth`; a UI for "busy".

**Regressions QA must watch.** `e2e:seats`, `e2e:update`, `e2e:resync`, the load test, `qa-probes-08 ip`, `qa-probes-10 sb,sj`.

---

### Brief ST — Shorter merge checks (M, 2.5; slot 2, wave 1)

**Goal.** A merge gate that runs the suites a change can reach plus a smoke set, so wave 2 merges take well under
an hour instead of three; `e2e:seedhouse` in under 9 minutes; the two cycle 10 flakes fixed test-side; and a perf
baseline that prints where it looked.

**Rulings (ST; R4, R5).**
- **Seed house** (`server/src/env.ts`, `scripts/e2e-seedhouse.mjs`): `GARDEN_DAY_MS_MIN` → 20,000. The suite runs at
  the shortest garden day that keeps it green under load (20-30 s; measured, stated in the suite header); every
  `within()` / `nextDay()` margin is re-derived from measured walk, panel and water times (logged per run). Checks
  keep their meaning and their five names; check 2 still needs two distinct waterers and a refused second water on
  the same day. **Flake fix:** no tap on a plot while a character stands on its bed (step A off, or tap the plot at
  a point no character covers, chosen from `snapshot()` positions); the cause goes in a code comment.
- **`e2e:leftovers` check 4** (`scripts/e2e-leftovers.mjs`): diagnose with the captured shots at load 3-4 (light
  changing between frames, an idle sway sample, a frame mid-update); fix the sampler test-side (e.g. pin the
  page's time of day for the two reads, or compare against a tolerance derived from repeated reads of one state,
  never a wider fixed tolerance without that measurement). If the cause is a product defect, stop and report.
- **Affected-suites gate** (new `scripts/lib/suiteMap.mjs`, `scripts/e2e-all.mjs --affected <base>`): a committed
  table `suite → path globs`; the runner takes changed paths = `git diff --name-only <base>...HEAD` ∪ the working
  tree diff ∪ untracked files; runs the union of matching suites plus the smoke set **`acceptance`, `phone`,
  `update`, `seats`**; prints which suites it skipped and why. **Fails closed:** any changed path no glob matches,
  a missing or unknown `<base>`, any git error, or a change under the always-full list runs **every** suite.
  Always-full list: `shared/src/{index,protocol,config,collision,levels,jump}.ts`, `shared/src/world/**`,
  `shared/src/building/**` (SG this cycle), `client/src/player/**`, `client/src/net/**`, `client/src/world/{World,
  geom,materials}.ts(x)`, `server/src/rooms/**`, `server/src/{index,services}.ts`, `package.json`, the lockfile,
  any `vite`/`tsconfig`/`vitest` config, `scripts/lib/**`, `scripts/e2e-all.mjs`, `scripts/lib/suiteMap.mjs`.
  Docs-only changes (`docs/**`, `*.md`) run the smoke set only. `e2e-all.mjs` refuses to start (exit 2) if any
  `SUITES` name is missing from the map (self-check on every run; there is no vitest for `scripts/`).
  `--affected` defaults to `--jobs 1`; `--jobs 2` with it is allowed once QA's measurement (section 7) recommends it.
- **Perf view (PB's remainder)** (`scripts/perf-baseline.mjs`): each view's printed line gains the camera focus and
  the player's position (already in `snapshot()`); a new record "default view looks where the reference looked":
  the camera focus within 1 m of the reference's and the player within 0.3 m of `HOME`, else it fails with "a
  different view: camera at (x, z), player at (x, z), reference (x, z)" and the per-group `breakdown()` diff.
  Older reference files without a focus skip that comparison with a note.
- **Not in ST:** the `--jobs 2` full-pass measurement (combined QA), any check removed or loosened, a faster renderer.

**Files the builder may edit.** `server/src/env.ts` (the `GARDEN_DAY_MS_MIN` constant and its doc comment only),
`server/test/garden.test.ts` (the `gardenEnvFrom` case only), `scripts/e2e-seedhouse.mjs`, `scripts/e2e-leftovers.mjs`,
new `scripts/lib/suiteMap.mjs`, `scripts/e2e-all.mjs`, `scripts/perf-baseline.mjs`, `scripts/lib/*` only if a helper
must change (say which in the report), `package.json` (an `e2e:affected` script line if wanted), README "Testing"
(the gate, the always-full list, the seed house day, the perf view line). **Forbidden:** anything else under
`server/src`, `client/src`, `shared/src`; other suites' checks; `vitest.config.ts`.

**Test pins that may be re-pinned (named).** `server/test/garden.test.ts` "gardenEnvFrom: defaults…" (l.604-619):
the boundary case `'59999'` becomes `'19999'` (refused) and a `'20000'` case is added; the `'60000'` cases stay.
`docs/perf/baseline.json` gains the focus fields **only** through a `--write` run that otherwise matches the
committed counts.

**Hard constraints.**
1. No check removed, skipped, silently retried or loosened; `git diff --stat` shows only the files above.
2. Production behaviour unchanged: default garden day 86,400,000; the production warning when `GARDEN_DAY_MS` is set stays.
3. The gate never runs fewer suites than the map says; on any doubt it runs all of them.

**Acceptance.**
1. `node scripts/e2e-seedhouse.mjs` **three runs in a row, 5/5 each, each ≤ 9 minutes** (target 7), load average
   ≥ 3 during at least two (recorded); plus once with `E2E_WEATHER=on SEASON_PHASE_FORCE=deep_winter
   WEATHER_FORCE=snow:0.8` (the run where check 2 failed in cycle 10).
2. `node scripts/e2e-leftovers.mjs` **five runs in a row** at load 3-4, all green; or a written diagnosis naming a
   product defect (then stop; the check stays red and is recorded).
3. `node scripts/e2e-all.mjs --affected 9b85599 --list` on four prepared diffs prints: (a) a change to
   `client/src/world/Garden.tsx` only → `seedhouse` and the smoke set (plus whatever else the map names for it,
   listed in the report); (b) a change to `shared/src/building/catalog.ts` → every suite; (c) a new file
   `foo/bar.txt` → every suite; (d) `README.md` only → the smoke set. A bad base (`--affected nosuchref`) → every
   suite with the reason printed. Removing one suite from the map → exit 2.
4. `npm run perf:baseline` (default) matches the committed reference and prints focus and position per view;
   `-- --tier phone`: 48 programs / 548 calls with the focus printed; a run with `--views garden` as the only view
   is not compared (diagnostics), and a deliberately moved default camera (local edit, not committed) fails with the
   "different view" message.
5. Typecheck, `npm test` green.

**Regressions QA must watch.** `e2e:seedhouse` (default and forced winter), `e2e:leftovers`, `perf:baseline`, the
gate's lists on the real cycle 11 merges.

---

### Brief PO — Phone overlays that leave you visible (S, 1.5; slot 3, wave 1)

**Goal.** On a phone, the arrival card, the gathering note and the other prompts no longer sit on the player's own
character, a name tag or the way west from the spawn; the place-name banner never draws over a prompt toast; Edit
character's last heading is never under its action bar.

**Rulings (PO).**
- **Re-shoot first** at 390×844 and 844×390 (Pixel 7 emulation) and list which of the six findings still show: arrival
  card over the character (portrait); arrival card covering the way west from the spawn (cycle 10 QA); gathering
  note over the character and a name tag (landscape); arrival card beside an open Settings sheet (landscape, cut
  off); place-name banner over a prompt toast after a rejoin; Edit character's "Bottom" heading under the bar; map
  "Now:" label over a place name. Fix only what still shows; record the rest as "not reproduced" with the shot.
- Arrival card and hint (`TodayCard.tsx`, `today.css`): on touch portrait in the top band under the top bar, clear
  of the character's projected box and of the screen region west of the spawn on the default camera; hidden while
  any sheet is open. Prompts (`GatheringToast.tsx`, `TakeDownToast.tsx`, `KeepPlaceToast.tsx`, `ui.css`): in
  landscape anchored to the side the character is not on. Banner (`Hud.tsx` `LocationCard`): waits while
  `usePromptSlot` has any prompt wanting the slot, then shows. Edit character (`CustomizationScreen.tsx`): the
  scroll area reserves the sticky bar's height. Map (`MapPanel.tsx`): only if the re-shoot shows the overlap.
- DOM and CSS only; no new prompt, no text change except where a moved element needs none.

**Files the builder may edit.** `client/src/ui/{TodayCard,GatheringToast,TakeDownToast,KeepPlaceToast,Hud,
CustomizationScreen}.tsx`, `client/src/ui/promptSlot.ts` (read helpers only), `client/src/ui/{today,ui}.css`,
`client/src/ui/panels/MapPanel.tsx` (only if needed), `client/test/*` (new cases), new `scripts/e2e-overlays.mjs`,
`scripts/e2e-arrival.mjs` and `scripts/qa-phone-09.mjs` (expected rects only), `package.json` + `scripts/e2e-all.mjs`
+ `scripts/lib/suiteMap.mjs` (one line / one entry each, after ST merges), `docs/screenshots/overlays/` (new),
README ("Phones" paragraph; Not verified). **Forbidden:** `client/src/world/*`, `client/src/net/*`,
`client/src/player/*`, any server or shared file, `ui/lib/mapLabels.ts` placement rules (call them, do not change them).

**Test pins that may be re-pinned (named).** The expected card / toast rectangles in `scripts/e2e-arrival.mjs` and
`scripts/qa-phone-09.mjs`, each with the reason in a comment; nothing else.

**Acceptance.**
1. `npm run e2e:overlays` (port 2763) twice in a row, **five checks**: (1) each prompt due in turn at 390×844 and
   844×390: the character's projected centre and its name tag are not covered (`elementFromPoint`), and no control is;
   (2) portrait: a tap 3 m west of the spawn on the default camera reaches the ground (not the card) before "Got it";
   (3) landscape with Settings open: no arrival card; (4) a forced reconnect with a prompt toast up: banner and toast
   never overlap in any sampled frame (rects every 100 ms for 4 s); (5) Edit character: the last heading's rect is
   above the bar's; zero console errors on both pages.
2. `e2e:arrival`, `e2e:phone`, `e2e:leftovers`, `e2e:gatherings` once each; `node scripts/qa-phone-09.mjs` and
   `node scripts/qa-phone-10.mjs` once each (record results).
3. Screenshots `docs/screenshots/overlays/` before/after for every fixed finding, both sizes.

**Out of scope.** New prompts, the onboarding flow, desktop layout, the map's placement algorithm.

**Regressions QA must watch.** `e2e:arrival`, `e2e:phone`, `e2e:gatherings`, `e2e:takedown`, `qa-phone-09/10`.

---

### Brief TQ — The town through the seasons (M, 2.5; slot 4, wave 1 code → wave 2 suite)

**Goal.** In deep winter the Town Square's beds are bare mulch and the flower cart and window boxes hold evergreen
sprigs with a few red berries; snowdrops in late winter, crocus then daffodil in March, tulips in April-May, today's
summer flowers in summer, asters in autumn; the same geometry, colours only, no new draw call.

**Rulings (TQ; R1).**
- **TQ-0 first** (4.1), merged alone.
- **Tags** (`client/src/world/arch/kit.ts`): `flowerBox` petals `bloom`, its leaves `bloomLeaf`; `shrub`'s petal
  spheres `bloom`; `flowerPatch` petals `bedBloom` by default (a new optional last parameter `tag: BloomTag =
  'bedBloom'`), its leaf spheres `bloomLeaf`, stems untagged; `decor.ts`'s flower cart passes `'bloom'` (one argument).
  **No new `random()` call, no change to positions, colours, jitter, sizes or call order.** `buildings.ts`,
  `walkin.ts`, `props.ts`, `dressing.ts`, `furniture.ts` are not edited (they inherit).
- **Registration** (`client/src/world/Architecture.tsx`, `client/src/world/seasonLook.ts`): every **outdoor** chunk
  (key not starting with `int_`) whose builder has tagged ranges registers its colour attribute as a town template
  (`TemplateKind` gains `'town'`, appended; the ranges stored with it). Interior chunks are never registered (indoor
  pots keep blooming). The applier recolours **only the tagged ranges** (never walks the whole buffer), from the
  baked copy, by `bloomPalette(bloomStage(phase, progress))`; uploads the changed ranges with
  `BufferAttribute.addUpdateRange` (three 0.187) instead of the whole array; inside `seasonLookFrame`'s existing
  `SEASON_CHUNK_MS` budget, never in the first frame (looks apply only after the first weather payload, as today).
  Berries: a deterministic share by range index (no `Math.random`).
- **Paving** (optional, ≤ 0.5 day, dropped first): the paved cells' share of the frost and wet tints in
  `client/src/world/snowCover.ts` / `Terrain.tsx` paving data, a constant change only; skip if it needs more.
- **One switch:** `TOWN_BLOOMS` (4.1). `'summer'` → nothing registered; the town is today's bit for bit.

**Files the builder may edit.** New `client/src/world/bloomLook.ts`, `client/src/world/geom.ts` (TQ-0 only),
`client/src/world/arch/kit.ts` (tags and the `flowerPatch` parameter only), `client/src/world/arch/decor.ts` (the
cart's one argument), `client/src/world/Architecture.tsx`, `client/src/world/seasonLook.ts`,
`client/src/world/{snowCover,Terrain}.ts(x)` (paving constants only, optional), tests: new
`client/test/{bloomLook,geomTag,townBlooms}.test.ts`, `client/test/seasonLook.test.ts` (new cases), new
`scripts/e2e-townseasons.mjs`, `package.json` + `scripts/e2e-all.mjs` + suite map (after ST), new
`docs/screenshots/townseasons/`, README ("Weather and seasons": the town; `TOWN_BLOOMS`; Not verified),
`docs/ARCHITECTURE.md` (one sentence). **Forbidden:** the other arch files, `materials.ts`, any shader source,
`Nature.tsx`, `Garden.tsx`, `client/src/build/*`, server, shared.

**Test pins that may be re-pinned (named).** None. Existing `seasonLook.test.ts` expectations stay (TW's and SL's
tables untouched); new cases only.

**Hard constraints (each with a test).**
1. Every chunk's merged **positions hash** and every **untagged vertex colour** equal those at `9b85599` (recorded in
   `townBlooms.test.ts` from a build of `9b85599`).
2. `summer` and `TOWN_BLOOMS = 'summer'`: every chunk's colour hash equals the baked hash.
3. `info().programs` and draw calls unchanged in every phase on every tier (rule 8 numbers).
4. Interior chunks never registered; the applier never runs before the first weather payload.

**Acceptance.**
1. Unit: constraints 1-2 and 4; `bloomStage` for every phase and progress edge; the applier touches only tagged
   ranges (a spy on `addUpdateRange`), stays under `SEASON_CHUNK_MS` per call with a fake clock.
2. `npm run perf:baseline` (default) matches; `-- --tier phone|safe --phase deep_winter`, `--phase late_winter`,
   `--phase spring`: 48 / 38 programs, 548 / 322 calls (numbers in the report); the per-step town recolour time on
   `phone` reported (`snapshot().seasonLook.town.lastMs`).
3. `npm run e2e:townseasons` (port 2760, weather on, admin override drives phase) twice in a row, **five checks**:
   (1) desktop `deep_winter` noon: `snapshot().seasonLook.town` shows ranges registered, stage `bare`, bloom colour
   hash ≠ summer's; programs equal the summer run's; (2) `late_winter` → `snowdrop`, `early_spring` p 0.2 →
   `crocus`, `spring` p 0.3 → `tulip`; (3) `summer`: every town chunk's colour hash equals the baked one, positions
   hash unchanged in every phase visited; (4) Pixel 7 at `deep_winter`: calls within the baseline, no context loss,
   the look applied after the first frame; (5) zero console errors on both pages.
4. Screenshots `docs/screenshots/townseasons/`, desktop and Pixel 7, **at noon**: the Town Square in deep winter
   (no snow, and cover 0.6), late winter, early spring, spring, summer, autumn; a cottage window box close-up in deep
   winter and spring; one deep-winter shot with `TOWN_BLOOMS = 'summer'` for the owner's comparison.

**Out of scope.** New geometry, the fountain, trees, the holiday decorations, snow on the cart, indoor flowers.

**Regressions QA must watch.** `e2e:seasons`, `e2e:seasonlook`, `e2e:snow`, `e2e:terrain`, `e2e:phone`,
`perf:baseline` (default, phases, tiers), the town's look in every phase of the forced full run.

---

### Brief GT — Garden you can read (S, 1.5; slot 5, wave 1 code → wave 2 suite)

**Goal.** On a phone at default zoom a planted seed, a sprout and a bud are visible at a glance, and a player who
taps a plot stops in front of its bed instead of standing on the soil and hiding the plant.

**Rulings (GT; R2, R7).**
- **Readable plants** (`client/src/world/Garden.tsx`): a seed draws a soil mound plus a short marker peg in the
  packet's head colour; a per-stage scale table (seed, sprout, bud larger; flower as today); on tier `phone` ×1.25
  on top (a CPU matrix change). Every new shape lives inside the existing templates (the peg in the bud template):
  **≤ 4 draw calls, ≤ 2,000 triangles, `barkMaterial`, no new material or program**, nothing before the first
  `S2C.garden`.
- **Beds you stand in front of** (`Garden.tsx` only): the bed and its plants are drawn up to 0.5 m behind the
  station position along the plot's yaw so that the tap-walk end point (radius − 0.35 = 0.75 m from the station)
  lies outside the drawn bed; the station, its radius and the server's reach check do not move. A unit test keeps
  every drawn bed ≥ 0.3 m from the garden fences (`DECOR`), path edges and the other beds; if no offset passes, the
  fallback is a taller rim and the stage in words in the plot's panel (`client/src/activities/GardenPanel.tsx`).
- **The roof (R7):** the suite measures, at all four camera turns on Pixel 7, how many beds' centres are under House
  4's roof on screen (`roofFromScreen`, as the hop helper does) and reports it; prefer the offset direction that
  reduces it within the constraints above. No roof-fade, cutaway or camera change.
- **Not in GT:** live covered plots (dropped: QA, Q2), land back (parked: R2), any server or shared change.

**Files the builder may edit.** `client/src/world/Garden.tsx`, `client/src/activities/GardenPanel.tsx` (fallback
only), `client/test/garden.test.ts` (new cases) or new `client/test/gardenLook.test.ts`, new
`scripts/e2e-gardenlook.mjs`, `scripts/e2e-seedhouse.mjs` (**only** the plot tap / stand points, only if the bed
offset requires it, after ST has merged), `package.json` + `scripts/e2e-all.mjs` + suite map (after ST),
`docs/screenshots/gardenlook/` (new), README ("The Seed House garden"; Not verified). **Forbidden:** server, shared
(`protected.ts`, `activities.ts` included), `materials.ts`, `client/src/player/*`, `client/src/world/World.tsx`.

**Test pins that may be re-pinned (named).** In `client/test/garden.test.ts`, the cases that pin instance
positions at the station spot and the plant scale (`PLANT_SCALE` 1.45) — moved to the new offsets and table, with
the triangle and call budgets unchanged. Nothing in `shared/test/gardenStations.test.ts`.

**Acceptance.**
1. Unit: budgets (≤ 4 meshes, ≤ 2,000 triangles at a full garden), bed clearances, the walk end point outside every
   drawn bed for each plot, phone scale applied only on tier `phone`.
2. `npm run e2e:gardenlook` (port 2762, `GARDEN_DAY_MS` at ST's minimum) twice in a row, **five checks**: (1) Pixel
   7 at default zoom: a planted seed's projected height **≥ 8 px**, a sprout **≥ 14 px**, a bud **≥ 18 px** (from
   `snapshot().gardenMeshes` bounds, no pixel reading); calls ≤ the garden-free view + 4, programs unchanged;
   (2) A taps plot 1 on desktop and B taps plot 2 on Pixel 7: each ends outside its drawn bed, within reach, the
   panel opens; (3) the four camera turns: beds under the roof per turn, reported (not asserted); (4) desktop: plant
   sizes ≤ 1.6× today's (the miniature look), screenshot; (5) zero console errors; no frame carries a profile id.
3. `npm run e2e:seedhouse` (after merging ST) twice; `perf:baseline -- --views garden --tier phone` and `safe`:
   programs 44 / 34, calls ≤ QA's 471 / 218 + 4 (numbers in the report).
4. Screenshots `docs/screenshots/gardenlook/` (noon, desktop and Pixel 7): seed, sprout, bud, flower; a player at a bed.

**Regressions QA must watch.** `e2e:seedhouse`, `e2e:meadow`, `e2e:phone`, `qa-phone-10` garden checks, `perf:baseline` garden view.

---

### Brief SG — Garden pieces for spring; planters rest in winter (M, 2.5; slot 6, wave 1 code on TQ-0 → wave 2 suite)

**Goal.** Two new Garden pieces — a **flower bed** (1 × 2 m, on the ground) and a **window box** (hangs under a
window) — that follow the town's own seasonal palette, and existing planters that rest in winter (evergreen and
berries) and bloom again from late winter.

**Rulings (SG; R3).**
- **Catalog** (`shared/src/building/catalog.ts`): `'flower_bed'` and `'window_box'` **appended after `'snowman'`**,
  in that order. `flower_bed`: category `garden`, level 0, `layer: 'solid'` (or `'surface'` if it should be
  walk-over — builder's call, stated), variants appended in its own list. `window_box`: category `decor` or
  `garden`, `layer: 'mount'` with `mount: { y0, y1, depth, windowOnly: true }`, its band chosen **below the window's
  sill and clear of curtains' 0.85-2.15 m** so the existing same-face mount clash rule never refuses a box under
  curtains; refused on plain and door walls by the existing `mountWall`. Placeable all year (no `seasonal` flag).
  **No edit to `validate.ts` or `geometry.ts`**; if a rule edit proves necessary, stop and report.
- **Meshes** (`client/src/build/meshes.ts`): templates for the two kinds; their petals and the planter's flower
  heads tagged with TQ-0's `bloom` tag and leaves `bloomLeaf`, **no `random()` call added or removed in `planter`**.
- **Season** (new `client/src/build/bloomPieces.ts`, `client/src/build/BuildLayer.tsx` one hook): on a bloom-stage
  change (TQ-0 `bloomStage` from the phase in `client/src/net/weather.ts`, read only), recolour the tagged ranges of
  the cached templates of `planter`, `flower_bed` and `window_box` from their baked copies and upload them; **no
  re-group, no new mesh**; never in the first frame; within the `SEASON_CHUNK_MS` rule. `TOWN_BLOOMS = 'summer'`
  keeps pieces in summer too.
- **Thumbnails** (`client/src/build/thumbnails.ts`): always the summer look (rendered from the baked colours).
- **Server:** nothing beyond the catalog (existing placement, caps, rate limits, helpers rules). **No migration**
  (saved pieces store the kind's name; the wire sends the appended index; a stale tab skips unknown indices).

**Files the builder may edit.** `shared/src/building/catalog.ts` (two appended kinds and their variants only),
`shared/test/seasonalPieces.test.ts`, `client/src/build/{meshes,BuildLayer,thumbnails}.ts(x)`, new
`client/src/build/bloomPieces.ts`, `client/src/build/seasonalMeshes.ts` (only if a helper belongs there), tests: new
`client/test/bloomPieces.test.ts`, new cases in existing catalog tests, new `scripts/e2e-springgarden.mjs`,
`package.json` + `scripts/e2e-all.mjs` + suite map (after ST), `docs/screenshots/springgarden/` (new), README
(building pieces list; planters in winter; Not verified). **Forbidden:** every other file in `shared/src/building/*`,
`client/src/world/*` (import `bloomLook.ts` and `geom.ts` only), server, `materials.ts`.

**Test pins that may be re-pinned (named).** `shared/test/seasonalPieces.test.ts` "every cycle-08w kind comes after
them, in order; nothing else was added" (l.83-86): `slice(57)` becomes `slice(57, 62)` equal to the five 08w kinds,
plus a new case `slice(62)` equals `['flower_bed', 'window_box']`; the first-57 case unchanged. Any other test that
counts catalog kinds or a category's members: extended by the two kinds, named in the report.

**Hard constraints (each with a test).**
1. The first **62** kinds keep their exact order and indices (R3).
2. `planter`'s template positions and untagged colours equal those at `9b85599`; in `summer` its colours equal baked.
3. Zero new programs; ≤ +4 draw calls in a staged garden scene with both new kinds on every tier; triangles: flower
   bed ≤ 600, window box ≤ 400.
4. The window box is refused on a plain wall and on a door wall, accepted under a window with or without curtains.

**Acceptance.**
1. Unit: constraints 1-4; recolour touches only tagged ranges; thumbnails stay summer after a winter recolour.
2. `npm run e2e:springgarden` (port 2761) twice in a row, **five checks**: (1) desktop places a flower bed by the real
   UI, Pixel 7 sees it; (2) a window box refused on a plain wall and a door wall, placed under a window (with
   curtains) by the real UI; (3) admin phase `deep_winter` → `spring`: the three kinds' template colour hashes change,
   programs unchanged, calls unchanged; (4) a planter rests in `deep_winter` (stage `bare`) and blooms in `summer`
   (hash equals baked); (5) zero console errors on both pages.
3. `perf:baseline` (default) matches the reference (its seeded mix has no new kind); a run with
   `--phase deep_winter`: counts as rule 8. The recolour time for a 2,000-piece world on `phone` reported.
4. Screenshots `docs/screenshots/springgarden/` (noon, desktop and Pixel 7): both pieces in deep winter, late winter,
   spring, summer; a planter in deep winter beside the town's window boxes.

**Out of scope.** Bird feeder, repaint (RP), new garden-plot flower kinds, seasonal placement gates.

**Regressions QA must watch.** `e2e:build`, `e2e:build2`, `e2e:festive-build`, `e2e:drag`, `e2e:helpers`,
`e2e:helpers2`, `e2e:takedown`, `perf:baseline`.

---

## 6. Shared files (re-derived for `9b85599`)

| File | Briefs (merge order) | Rule / who goes second |
|---|---|---|
| `scripts/e2e-all.mjs`, new `scripts/lib/suiteMap.mjs`, `package.json` | ST, then PO 2763, TQ 2760, GT 2762, SG 2761 | **ST first.** Each later brief adds one `SUITES` line (port order on conflict) and one map entry; keep every line. |
| `scripts/e2e-seedhouse.mjs` | ST, then GT (tap / stand points only, if needed) | **ST first**; GT merges the integration branch before touching it. |
| `client/src/world/geom.ts`, new `client/src/world/bloomLook.ts` | TQ (TQ-0), SG imports | TQ-0 merged alone first; `geom.ts` frozen after; `bloomLook.ts` append-only by TQ. |
| `client/src/world/{seasonLook,Architecture}.ts(x)`, `world/arch/{kit,decor}.ts` | TQ | — |
| `client/src/world/Garden.tsx`, `client/src/activities/GardenPanel.tsx` | GT | — |
| `shared/src/building/catalog.ts`, `shared/test/seasonalPieces.test.ts`, `client/src/build/*` | SG | R3. |
| `client/src/ui/*`, `scripts/e2e-arrival.mjs`, `scripts/qa-phone-09.mjs` | PO | — |
| `server/src/http/addressLimits.ts`, `client/src/net/connection.ts`, new `shared/src/joinRetry.ts`, `shared/src/index.ts`, `scripts/qa-probes-10.mjs` | JR | `shared/src/index.ts`: one line, JR only. |
| `server/src/env.ts`, `server/test/garden.test.ts`, `scripts/e2e-leftovers.mjs`, `scripts/perf-baseline.mjs` | ST | the garden minimum and the env case only. |
| `README.md`, `docs/ARCHITECTURE.md` | all | own sections / paragraphs only; keep both sides on conflict. |

**Never touched by the slate:** rule 9's list, plus `shared/src/config.ts`, `shared/src/protocol.ts`,
`shared/src/building/{protected,validate,geometry}.ts`, `server/src/garden/*`, `server/src/services.ts`,
`materials.ts`, `docs/DEPLOY.md` (QA only).

---

## 7. QA plan for the combined tree (combined-QA brief)

**Who and when.** One QA worker after SG merges, nothing else on the machine. Branch `cycle11-qa` from the merged
tip; test-side fixes and docs only (a product defect is reported, not fixed, unless the orchestrator rules).
Ports: `qa-probes-11.mjs` on `QA_PROBE_PORT` **2766** (+2767), `qa-phone-11.mjs` on `QA_PHONE_PORT` **2768**; the
suites on their defaults.

1. **Gate per merge** (orchestrator, during the cycle): typecheck, `npm test`, the brief's suite twice, its
   "Regressions QA must watch", `perf:baseline` default. From ST's merge on, `e2e:all --affected <integration tip
   before the merge>` replaces the hand-picked regression list (R4); the orchestrator may always add suites.
2. **Full passes (the deploy-candidate gate; the `--affected` gate never replaces them):**
   - **Run A:** `e2e:all` with harness defaults, `--jobs 1` (the reference; time recorded);
   - **Run B:** `e2e:all` with `E2E_WEATHER=on SEASON_PHASE_FORCE=deep_winter WEATHER_FORCE=snow:0.8
     WEATHER_FORCE_COVER=0.6`, **`--jobs 2`** (the measurement ST gave up): wall time and load recorded; every suite
     red in B is re-run alone at `--jobs 1` — red alone = a defect or a flake to report; green alone = a `--jobs 2`
     interaction to record. README's recommendation follows the result;
   - `e2e:all --with-player --with-ui` subsets as in cycle 10; `server-integration`, `smoke-two-clients`, the load
     test (40 bots `--spread-addresses`, a restart mid-run: `rejoined 40/40`, 0 corrections);
   - **calendar:** `e2e:townseasons`, `e2e:springgarden`, `e2e:seedhouse` with the Node clock at 2027-02-15 10:00 UTC
     and 2027-03-01 10:00 UTC (the cycle 09 preload).
3. **Perf:** `perf:baseline` default (reference, with the new focus line); `--tier phone|safe` at every phase and
   `--weather rain:1`: 48 / 38 programs, 548 / 322 calls (rain on phone 49 / 549); `--views garden` at both tiers
   (≤ QA's 471 / 218 + 4); the town recolour and piece recolour times on `phone`.
4. **Probes** (`scripts/qa-probes-11.mjs`, record each): **JR** — 30 and 50 joins from one address in 3 s with the
   page's own retry logic (all in within 60 s / 90 s; the per-minute bucket untouched by refusals), 70 POSTs in 1 s
   (10 seats), spoofed headers with `TRUST_PROXY` off, the 429 text carries seconds only; **SG** — window box on a
   plain / door / window wall, under curtains, by a helper in someone's home, 30 placements in a burst (existing
   limits, `noteRateLimited`), a stale tab (old `PIECE_KINDS`) seeing the new kinds (skipped, no error); **TQ / SG**
   — `TOWN_BLOOMS = 'summer'` build: colour hashes equal baked; **GT** — a keyboard walker on a bed still sees the
   plant (screenshot), the reach check unchanged from 30 m (`too_far`).
5. **Phones** (`scripts/qa-phone-11.mjs`, 390×844 and 844×390): PO's six findings re-shot; the garden at default
   zoom (sizes), the four camera turns; the town square in deep winter at tier `phone` and a forced `safe`; one
   WebGL context, no context loss.
6. **Open findings to re-check from cycle 10:** `leftovers` 4 (5 runs at load 3-4), `seedhouse` 2 (default and
   forced winter), the perf two-state (the focus line in every run), the shared-address join (above).
7. **Screenshots review:** `docs/screenshots/{townseasons,gardenlook,springgarden,overlays}/` at noon, against
   cycle 10's `seasonlook/` and `seedhouse/`.
8. **Deploy notes:** `docs/DEPLOY.md` "Before you start" names the cycle 11 QA commit as the next verified commit,
   **after** the cycle 10 merge commit `9b85599` (section 10).
9. `git diff 9b85599 -- shared/test/fixtures server/test/fixtures shared/src/world` empty; `COLLIDERS` unchanged.

**Cannot be verified here:** real phones (the town in winter, the garden at default zoom, the overlays); the
shared-address join behind the real Fly proxy and a real carrier NAT; WebKit / iPhone; hosted Postgres.

---

## 8. Rulings

| # | Decision | Reason |
|---|---|---|
| R1 | **TQ may edit merged town geometry, colours only:** the `tag` option and range record in `client/src/world/geom.ts` (`GeoBuilder`, TQ-0, then frozen), tag arguments in `client/src/world/arch/kit.ts` (`flowerBox`, `shrub`, `flowerPatch`) and one argument in `decor.ts`. No `random()` call added or removed, no position, size, order or untagged colour change (positions hash and untagged colours pinned against `9b85599`). **Zero added programs and draw calls on phone and safe** (48 / 38 programs, 548 / 322 calls; rain on phone 49 / 549). Interior chunks never recoloured. Revert constant: `TOWN_BLOOMS = 'summer'` in `client/src/world/bloomLook.ts`. | Merged geometry is shared by every cottage in a chunk: only a tag that consumes no randomness is safe, and only colour values keep the phone budget. |
| R2 | **GT may NOT add a garden-only build margin in `shared/src/building/protected.ts` this cycle** ("land back" parked). A future brief may, only with: (a) a written exception to the Brief G rule for garden stations (a ring of walls already makes a plot unusable at today's 2.2 m, so the exception adds no new grief) **and** a margin ≥ `PIECE_CLEARANCE` + 0.2 m; (b) QA's exhaustive placement search re-run (47 kinds × 4 rotations, 0.5 m grid within 4 m of each garden station): nothing accepted within `PIECE_CLEARANCE` of any station; (c) a buildable-grid diff proving no cell outside the garden stations' circles changes; (d) `NATURE_MARGINS`, `clearableNature()` and `treeKeptFor()` unchanged (pins pass untouched); (e) the recovered area reported. | The committee's expected 1.3-1.4 m contradicts the rule it cites (≤ 0.38 m for a plot), and a rule-abiding margin would let pieces cover plots. About 10 m² is not worth a world-rule change before anyone has built near House 4. |
| R3 | **SG catalog append (R6 of cycle 10, re-stated): `'flower_bed'` then `'window_box'` appended after `'snowman'`; never inserted, never reordered; new variants at the end of their own lists.** `seasonalPieces.test.ts` pins the first **62** kinds exactly and the two new ones after them. SG's exception to rule 9 is `catalog.ts` only (no `validate.ts` / `geometry.ts` edit: the window box uses `mount.windowOnly`). No migration. | Saved pieces store names; the wire sends indices; stale tabs skip unknown indices but would misdraw shifted ones. |
| R4 | **ST: garden-day minimum 20,000 ms** (`GARDEN_DAY_MS_MIN`; tests only; production default and warning unchanged). **Merges from ST's on may use `e2e:all --affected <base>`**, which must fail closed (unknown path, bad base, git error or an always-full path → every suite; a missing map entry → exit 2) and always adds the smoke set (`acceptance`, `phone`, `update`, `seats`). **A full `e2e:all` (section 7, runs A and B) is still required before any deploy candidate.** | Three-hour gates serialised cycle 10; a gate that can only over-run cannot hide a regression, and the deploy still waits for the full pass. |
| R5 | **PB is not a brief.** Its remainder (print camera focus and player position per view; fail a default view that is not where the reference looked, with the `breakdown()` diff) goes into ST (≈ 0.25 day). | Cycle 10 QA did the diagnosis (23+ runs; a garden-centred view reproduces the reduced shape). |
| R6 | **Shared-address joins: Brief JR in the slate (slot 1).** The server takes the per-minute `matchmake` token only when `matchmakeBurst` grants; the 429 text names the wait in seconds; the client treats a matchmake 429 as "busy" and keeps waiting (`joinRetryDelayMs`, jittered, ≤ 15 s per wait, up to 90 s in all), without the health-probe shortcut. **`matchmakeBurst` stays 10** (0.5/s); a higher burst for `TRUST_PROXY` addresses is rejected (on Fly every address is behind the proxy, so it would just raise the burst for everyone). Revert: the burst to 20 is a one-line `CONFIG` change if the owner hears of a group waiting (section 10). | Cycle 10 QA measured 11 of 30 giving up; the server change keeps every seat-guard bound (10 + 0.5/s per address); the client change only spreads retries. |
| R7 | **House 4's roof over the garden: measured, not changed.** GT reports beds under the roof per camera turn; no roof-fade, cutaway or camera change this cycle. | Roof and cutaway code serve every building; the beds read at the other two turns; real players' turns are unknown until a deploy. |
| R8 | **TQ-0 is the cycle's only interface commit**, landed by the TQ builder as its first commit (`bloomLook.ts` + the `geom.ts` tag), merged alone by the orchestrator after typecheck and `npm test`; SG branches from that integration commit. | SG must recolour with the same palette and the same tag mechanism as the town. |
| R9 | **Test flakes:** `e2e:leftovers` 4 and `e2e:seedhouse` 2 are fixed test-side in ST (diagnose, then fix; a product defect stops the builder). **The admin Gazette compile duplicate is parked as filler** (admin-only, low). | ST owns both scripts this cycle; the compile is only reachable with the admin token. |
| R10 | **Full passes measured, not assumed:** the combined QA runs the default pass at `--jobs 1` and the forced-winter pass at `--jobs 2`; README's recommendation follows the result. | 4h12 / 3h10 per pass; the last `--jobs 2` figure is from eleven suites (cycle 02). |
| R11 | **SI not this cycle; AL in cycle 12.** No movement-fixture ruling is made now; the committee's extended MF rule ("a widened door: every direct change within 1.5 m of the removed collider span") is recorded as the starting proposal for when SI comes. | Stage 1 has had no real player; nothing blocks on it. |
| R12 | **Ports 2760-2764 for the cycle 11 builders (2764-2765 JR's repro), 2766-2768 for the combined QA, 2769 reserved.** | Fresh block, clear of 2722-2726 and 2750-2752 and every default in `scripts/`. |
| R13 | **Standing rules bind** (section 3): no migration or persistence schema change (`world_kv` only), server authority, rate limits with `noteRateLimited`, no new lights or shader programs on phone and safe, no edits to rooms or movement fixtures, no profile ids to clients, no `fly.toml` edit, never skip or disable a test to get green. | Unchanged since cycle 10. |

---

## 9. Not approved this cycle (verdicts)

| Code | Verdict | Reason |
|---|---|---|
| **GT: live covered plots** | **dropped** | Cycle 10 QA: a plot cannot be covered through the game. Re-propose only with R2's margin change. |
| **GT: land back** (garden-only build margin) | **parked** | R2. |
| **PB** as a brief | **folded into ST** | R5. |
| **AL** The island almanac | **parked** to cycle 12, after cycles 09-10 are deployed | Its record starts at MQ's override log going live. |
| **SI** House 4's interior | **parked** (reversible default D1) | R11. |
| **Admin Gazette compile adds an issue per call** | **parked, filler (≈ 0.25 day)** | Spec for whoever takes it: `POST /api/admin/gazette/compile` for a period that already has an issue returns that issue (200, `existing: true`) unless the body says `replace: true`; `server/src/gazette/index.ts` and `server/test/gazette.test.ts` only; `qa-probes-10 --only gz` MM-5 then holds. |
| **A higher `matchmakeBurst` for proxied addresses** | **rejected** | R6. |
| **`--jobs 2` re-measured inside ST** | **moved** to the combined QA | R10. |
| **HI, KS** | **held** | Wait for R4's counts (cycle 10), which wait for a deploy. |
| **RP** Repaint | **held** | SG edits the build code this cycle; with or after SG. |
| **SF** Snowball fights | **parked** to November 2027 | Unchanged. |
| **Faster headless renderer** | **proposed (unchanged)** | Needs `libegl` packages from the environment's owner. |

---

## 10. Needs owner

### Reversible defaults adopted for the owner (each says how to revert)

| # | Default | How to revert |
|---|---|---|
| D1 | **SI (House 4's interior) not this cycle.** Reconsider after stage 1 (the garden) has a few weeks of live use; the fixture ruling is made then (R11). | Ask for it; nothing is built until then. |
| D2 | **Town flowers by season** (TQ, and SG's pieces and planters): deep winter = evergreen sprigs with a few red berries in the boxes and on the cart, bare mulched beds; late winter = snowdrops; March = crocus, then daffodil; April-May = tulips; summer as today; autumn = asters. | One constant: `TOWN_BLOOMS = 'summer'` in `client/src/world/bloomLook.ts` restores today's town and keeps pieces in summer. |
| D3 | **Deploy the cycle 10 tree — merge commit `9b85599` on the integration branch — before 20 December**, and **cycle 11 separately**, after its own QA. | Deploys are your call at any time; deploying both together later is possible but loses TD's take-down note before 7 January. |
| D4 | **Seat burst stays 10** with JR's retry fix. | `CONFIG.rateLimits.matchmakeBurst.capacity` 10 → 20 (one line, a deploy) if you hear of a group waiting. |

### Only the owner can do these (dated)

1. **Deploy the cycle 10 tree (`9b85599`) before 20 December** (`fly deploy`, a few seconds' disconnect): TD's
   take-down note must be live before 7 January; SL, SD and MM then get weeks of real use before 15 February and
   1 March. (DEPLOY.md still names "the tip of `cycle10-qa`"; `9b85599` is that commit merged, same content.)
2. **Deploy cycle 11 after its combined QA is green**, ideally by **8 February** (the winter town and the snowdrops
   from 15 February); in any case before 1 March.
3. **A real-device look on your Pixel** after each deploy, at noon: the cool winter (SL); after cycle 11, the Town
   Square's winter beds (D2), the garden at default zoom (GT), the arrival card and prompts (PO). If the town looks
   wrong to you: `TOWN_BLOOMS = 'summer'`.
4. **One shared-address check after the cycle 11 deploy** (behind the real Fly proxy): three or more phones on one
   Wi-Fi joining at once; all should be in within a minute.
5. **About a week after the cycle 10 deploy (so by about 27 December): read the memory line**
   (`GET /api/admin/disk`). Run `fly scale memory 2048` (**costs money**) only if "peak this week" is above 800 MB or a
   backup was refused for memory (cycle 10 R2).
6. **By 16 February: the counts-only summary** for the cycle 12-13 inputs (cycle 10 R4): the disk report's memory
   line, `GET /api/admin/perf` phone medians by `precip`, gatherings with two or more people, roughly how many
   moderator actions, how many garden plots had a bloom. No ids or names.
7. **Before 1 March: the rain-on-phones check** (`GET /api/admin/perf`, phone rows with `precip` rain/snow vs none);
   `fly secrets set WEATHER_PHONE_PARTICLES=0` only if more than 15 % slower or a lost context.
8. **Secrets:** none new. `GARDEN_ENABLED=0` stays the garden's off switch. **Money:** none in the slate.
   **Environment (not money):** `libegl` / Mesa EGL packages if you want the faster headless renderer row.

Nothing in this cycle needs a builder to deploy, adds a secret or an external service, or removes anything you asked for.
