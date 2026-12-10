# Cycle 13 — Ideas committee proposals

Date: 2026-12-10 (Thursday). Read-only pass on the integration tree `f8b46ec` ("Merge branch 'cycle12-qa'"), which
holds all of cycle 12 (BM, FL, GB, PL, AL, TJ, PV, WB) and its combined QA (probes, phone checks, the `gardenmap` test
fix, notes; no product change). Nothing was built, tested or launched for this file: the committee read code, `git
log` and the documents. No other worker is on the tree.

Sources:
- `docs/ideas/README.md`, `docs/ideas/backlog.md` (every open row; in particular the eleven rows cycle 12's builders
  and combined QA added), `docs/ideas/cycle-12-proposals.md` (format), `docs/ideas/cycle-12-decisions.md` (section 3
  binding rules, section 8 rulings R1-R15, section 9 verdicts: **AL-2** deferred with a spec, **SI** parked; section 10
  owner defaults D1-D6), `docs/DEPLOY.md` ("Before you start": three separate deploys, cycle 10 → 11 → 12), README
  *Cycle 12, Brief FL*, *Cycle 12, Brief TJ*, *Cycle 12 combined QA*, *Cycle 12, Brief PV: the tier reference*, and
  Not verified (*Cycle 12 (Brief TJ)*, *(Brief GB)*, *(Brief AL)*, *(QA notes)*);
- code read to size the work (line numbers at `f8b46ec`):
  - client: `world/Nature.tsx` (`makeInstanced` l.324-354: `registerNatureSlot` l.340 **before**
    `computeBoundingSphere` l.350; the whole build inside `useMemo` l.384-591; ground cover tested with `collidesAt`
    l.467 and l.508), `world/natureMask.ts` (`registerNatureSlot` zero-scales an already-hidden id at registration;
    `apply`, `resetNatureHidden`), `world/MeadowDecor.tsx` (`registerDriftSlot` l.156, `covered` l.163, `syncDrifts`
    l.171: drift flowers hidden under ground-level pieces), `main.tsx` (`StrictMode` l.12), `build/sync.ts`
    (`applyCleared` l.64-77 → `resetNatureHidden` / `setNatureHidden`; `setExtraInteractables` l.316),
    `world/Garden.tsx` (`GARDEN_CAPACITY = 6 * PLANTS_PER_PLOT` l.32, four instanced meshes with `barkMaterial`),
    `activities/GardenPanel.tsx` (`Result` l.24-33 reads the store's one `result`, not keyed by plot; `SeedBoxPanel`
    l.86, `PlotPanel` l.123), `net/garden.ts` (`result` l.24, set l.56), `ui/Hud.tsx` (`GFX_NOTICE_MS = 20_000` l.377;
    `GfxNotice` l.383-394 starts its timer when it shows; `holdControlsHint` l.466; `cam-rotate-left` l.646),
    `ui/ui.css` (`.toasts` l.734, the portrait rule under the hint l.1343), `ui/TodayCard.tsx` (`todayLines` l.47-60,
    up to four lines), `ui/panels/AlmanacView.tsx` (legend l.180, colophon l.241 "snowmen are counted as they go up",
    refetch on a new snowman id l.267-276), `ui/panels/GazettePanel.tsx` (l.47: the "From N recorded events" line is
    already hidden when `eventIds` is empty), `net/gatherings.ts` (place name l.123-124, map position l.195-197),
    `activities/Outdoor.tsx` (finished Workshop projects drawn with existing materials);
  - server: `weather/almanac.ts` (`noteChange` l.354-362 adds every `added` snowman, removals never subtract; cache key
    l.373 includes `tallyVersion`), `services.ts` (gazette created l.76, almanac l.105-108 after it, garden l.127-129
    with its own piece repository), `building/index.ts` (`PieceChange` l.195; snowman caps l.1073-1083;
    `changed({ added })` l.1104), `gazette/index.ts` (`compileIssue` l.301-304: `minEventsForIssue`, the
    `numbers` rewrite), `gazette/templates.ts` (`numbers`, section `by_the_numbers`, l.235-240), `http/admin.ts`
    (compile handler l.150-170: an explicit `periodStart` that is finite and > 0 goes to the database unchecked),
    `garden/index.ts` (header l.1-33; `PACKETS_BY_PHASE` l.81-88; `GardenService` l.221; message types l.500),
    `interactions/index.ts` l.413-419 (station and home-door kinds are routed by `WorldRoom`), `activities/index.ts`
    (`interact` resolves only static `STATIONS`, l.828-856; "Every project on the list is finished. More are planned."
    l.595), `gatherings/index.ts` (`inPlace` l.443), `memory/today.ts`, `http/api.ts` (`todayFor` l.34);
  - shared: `collision.ts` (`createCollisionWorld` l.167, `queryAll` l.182-187 adds the dynamic layer and skips
    `disabled`; `collidesAt` l.251), `protocol.ts` (`PieceView.ownerId` l.770; `GardenPlotView` l.1421, `GardenPayload`
    l.1432, `GardenError`), `today.ts` (`TODAY_KEYS` l.22, pinned by `server/test/today.test.ts` l.123),
    `gatherings.ts` (`GATHERING_PLACES` l.14), `activities.ts` (`PROJECTS` l.398-424, glazes last), `weather.ts`
    (`seasonPhaseAt` l.226: `early_spring` 1 March, `spring` 1 April, `summer` 1 June), `config.ts` (`protocolVersion:
    2` l.20; `snowmenPerProfile` 3, `snowmenPerWorld` 60 l.437-438; `garden` l.487);
  - scripts: `e2e-acceptance.mjs` (`closeOverlays` l.129-136 never answers the readings prompt; `goInteract` l.182,
    its interior filter l.223-224; both portal walks l.643, the portal checks l.650-651), `lib/phone.mjs` (`hop`
    l.100-162: after six nudges l.136-141 the point is tapped even if it still picks a person or thing;
    `hopInto` l.165; `answerPerfPrompt` l.248), `perf-baseline.mjs` (`natureState` l.469, `DYNAMIC_MESHES` l.595),
    `docs/perf/baseline.json` (2026-11-29, dev client, default view 547 calls), `docs/perf/baseline-tiers.json`
    (phone 548 / 686 / 472), `vitest.config.ts` (no `testTimeout`), every port default in `scripts/` and
    `package.json` (**2780-2799 free**).

Format as in cycles 06-12: sizes are for one builder, **S ≤ 1.5 builder-days, M 2-4, L 5+**. Each candidate has at
most one new browser suite of ≤ 5 checks (desktop + Pixel 7 touch through `launchBrowser`), on a fresh port. Every
candidate keeps the binding rules of cycle 12 section 3 (restated in R15): server authority; validated, moderated
player text; a per-profile rate limit with `noteRateLimited` on anything new in a room; no secrets in the client; no
simulated players, counts or activity; no paid or external service; one machine, one process; **no migration, no
persistence schema change (`world_kv` / existing tables only)**; no profile id or name in a public count; on tiers
`phone` and `safe` **no new shader program, no new real-time light, nothing new in the first frame**; **no edit to
`server/src/rooms/*`, the movement fixtures or `client/src/player/*`**; no `fly.toml`; the first 64 catalog kinds
pinned; protocol version **2** unless a proposal says otherwise (none does); never skip, loosen or silently retry a
test. Perf baseline (rule 8): **programs 48 phone / 38 safe; draw calls 548 / 322** in the default view; rain on phone
49 / 549.

## Where we are

**What cycle 12 delivered (`f8b46ec`, QA'd).** BM (build floods reach the automatic mute; zero strikes on honest
drags), FL (acceptance 6's ground search falls back to the hop or a camera turn), GB (the bed map in both garden
sheets), PL (landscape hint top-left, the readings prompt waits for the hint, an honest busy line in onboarding), AL
(the Gazette's Almanac tab, four `world_kv` keys, the admin compile duplicate), TJ (`homedoor`, `blank`, `rain` hold
under `--jobs 2`), PV (`--compare-tiers` and `baseline-tiers.json`; the perf "second state" diagnosed as a product
state), WB (`?winterBeds=frost`, default mulch). Combined QA: **run A (the deploy gate) 55 of 55 green**; run B
(`--jobs 2`, forced deep winter) 50 of 53 (acceptance 6, leftovers 4, gardenmap 3 — the last fixed test-side).

**Live versus undeployed.** Nothing from cycles 09-12 is live; live is still the winter release (08 / 08w). The
owner's dates (DEPLOY.md): cycle 10 (`9b85599`) before 20 December, cycle 11 (`69ecb1c` + re-check) ideally by 8
February, cycle 12 (tip of `cycle12-qa`) after it, all before 1 March. **No player feedback and no live numbers reach
this committee**, so every "after real use" condition (HI, KS, SI, the 16 February counts) still waits.

**What cycle 12 left open (backlog rows, each with a repro):**
- the deploy gate: `e2e:acceptance` check 6 red in 5 of 10 runs on QA day (phone B walks into the Town Hall on its way
  to The Unknown and stays in its north-east corner, the readings prompt across the top; older than cycle 12); one
  `leftovers` 4 recurrence under `--jobs 2`; `e2e:blank` 10's Settings tap lands 16-17.4 s into the notice's 20 s
  under load; the `homedoor` stray player card (cause unknown) and `gardenmap` 3's stray card (fixed in the suite);
- performance: **Nature's layout and culling depend on whether the join snapshot arrives before Nature is built**
  (production too). In the usual state 71 wholly cleared plant meshes are still drawn every frame (bounding sphere of
  radius 0 at the origin) and 55 partly cleared ones have spheres stretched to the origin; the other state draws
  370 calls instead of 548 in the default phone view. In the dev client the perf runs use, `StrictMode` builds Nature
  twice and registers the discarded build. `perf:baseline` (default) cannot see the state, and `baseline.json`'s
  corner / meadow figures are an older tree's;
- abuse: **the almanac's public snowman count rises with every placement** (AB-5: one player, five place/remove → +5;
  only the `build` bucket limits it);
- small: a garden result shows on the wrong plot's sheet (GB-5); admin compile → 500 for `periodStart: 1e20` (should
  be 400; pre-existing); the almanac's first day cell below the fold at 844×390; the rotate-left button over the
  stepped-down notice's right end; the seed box 0.97 m from plot 1 (a note, no change needed);
- taste: the committed `frost-*` shots read as white flowers, not frost (D1: default stays mulch).

**Parked into or waiting since cycle 12:** **AL-2** (the almanac's weekly Gazette line, deferred with a spec), **SI**
(House 4's interior, D5: until the garden has weeks of live use).

**The calendar the committee planned against.** Today is 10 December. Cycle 13 can merge around 17-21 December and
pass its combined QA before the holidays or in the first days of January. The garden's spring packets (daffodil,
crocus) start on **1 March** (`early_spring`), tulips on 1 April (`spring`), summer on 1 June. So whatever players
should find in March-May must be in a commit the owner can deploy **before 1 March** — a fourth deploy after cycles 10,
11 and 12, or folded into the cycle 12 one if he prefers (owner question 1). The committee therefore asked, beyond
the fixes: what will a March player want that is not built? Its answer: **a garden that does not fill up and that
brings people to each other's homes** (HB), **a reason to meet at the garden** (TG), and **something for the whole
island to make together in spring** (SP, ranked last).

## Candidates

| Rank | Code | Name | Type | Size (builder-days) | Champion → objector | Needs a ruling |
|---|---|---|---|---|---|---|
| 1 | **AG** | A deploy gate you can trust: acceptance 6 walks out of the Town Hall; hop never taps a person | maintenance (tests) | S (1.5) | engineer → new player | `scripts/lib/phone.mjs` (Q4) |
| 2 | **AW** | The almanac, honest and weekly: snowmen counted at their peak, the weekly Gazette line | update (+ AL-2) | S (1.5) | community/moderation lead → engineer | the count's meaning (Q2), a fifth key (Q3) |
| 3 | **NJ** | Nature that does not wait for the join: one layout, true culling, fewer phone draw calls | performance | M (2) | engineer → world/art director | re-recording both perf references (Q1) |
| 4 | **HB** | Home beds: plant your packet in your own flower bed; neighbours water it | new feature | M (3.5) | regular builder → engineer | `services.ts`, protocol append (Q5) |
| 5 | **LF** | Little fixes players see: a result on the right plot, a notice that waits for the world, a corner left clear | update | S (1) | new player → engineer | no |
| 6 | **TG** | The garden in the island's news: a "Today" line and the Seed House as a gathering place | update | S (1.25) | new player → community/moderation lead | an old tab's place name (Q6) |
| 7 | **VT** | Unit tests that hold under load (the 5 s timeouts) | maintenance (tests) | S (0.5) | engineer → regular builder | no |
| 8 | **SP** | The Workshop's spring project: baskets and bunting for the Seed House | new feature | S (1.5) | world/art director → engineer | no |

Mix: new features **HB**, **SP** (and AL-2 inside **AW**); updates **AW**, **LF**, **TG**; performance **NJ**;
maintenance / test health **AG**, **VT**. Total ≈ **12.75 builder-days** for all eight; the recommended slate (ranks
1-7) is **11.25**.

Considered and **not proposed** (see "Parked ideas"): a revised frost tint (WB-2), SI, "leave your packet for a
neighbour", kites and a maypole, spring birds, a higher `auth` refill, the seed box stand point, HI, KS, RP, SF.

---

### AG. A deploy gate you can trust: acceptance 6 walks out of the Town Hall; hop never taps a person

**Value (for every deploy, and so for every player waiting on one).** The owner deploys only a commit whose full
`--jobs 1` pass is green (R7). On QA day `e2e:acceptance` check 6 was red in 5 of 10 runs at load 2.4-3.2, for a test
reason older than cycle 12: phone B, walking to The Unknown, enters the Town Hall and stays in its north-east corner
(its taps from inside stay inside), or gets out after the 20 s portal window. Four deploys are due before 1 March;
each one's gate is now a coin toss on one check. AG fixes the walk, and the shared hop's one known way of opening a
player card by accident.

**Champion: engineer.** Two defects, both read in the code: `goInteract` (`scripts/e2e-acceptance.mjs` l.182) filters
taps that would walk *into* a room (l.223-224) but has no way *out* of one it did not mean to enter, and its
`closeOverlays` (l.129-136) closes chat, sheets and the hint but never the phone readings prompt that stood across the
top in every failing shot (`lib/phone.mjs` already has `answerPerfPrompt`, l.248). And `hop` (`lib/phone.mjs`
l.100-162) nudges a tap point off a person or thing six times (l.136-141) and then **taps it anyway** if the sixth
point still picks one, without picking again just before the tap (people move): the likeliest cause of the stray
player cards in `gardenmap` 3 (QA) and `homedoor` 3 (TJ, "cause unknown").

**Objection: new player.** "A third cycle on the same check." **Answer adopted:** this time the failing mode is
diagnosed (QA's re-measure on port 2774, ten alternating runs, shots and positions) and the fix is the one QA's brief
named; AG also takes the hop fix, which every phone suite shares, so the same class of stray card stops everywhere,
not suite by suite. Capped at 1.5 days.

**Scope (files likely touched).** `scripts/e2e-acceptance.mjs` (`goInteract`: when the walker stands in an interior
that neither the walk's start nor the target is in, leave through that interior's door — `door.inside` →
`door.outside` by `keyboardRoute`, the reverse of `hopInto` l.165 — before the next tap, logged and shot as FL's
fallbacks are; `closeOverlays` answers the readings prompt with `answerPerfPrompt`, imported), `scripts/lib/phone.mjs`
(`hop`: re-pick the final point immediately before tapping; a point that still picks a person, thing or roof is not
tapped — keyboard route instead, as for a point off the canvas; one log line), `scripts/e2e-leftovers.mjs` (check 4:
log each drafted look's torso read beside the noise reads on failure, and pick the drafted looks so no pair is
within 2.5 × noise of the saved look on SwiftShader — test data, the 2.5 × rule unchanged), README "Testing". **Not
touched:** product code, `scripts/lib/browser.mjs`, `portalWindowMs` (a product rule).

**Abuse cases.** None (test side).

**Phone rules.** None.

**Size.** S, 1.5 builder-days (diagnosis is done: 0.75 code, 0.75 measured runs).

**Risks.** `scripts/lib/**` is an always-full path: AG's merge runs every suite (scheduled as the cycle's one full
gate, or before another always-full merge). A hop that refuses more points could be slower: budget no suite's median
more than 10 % slower.

**Verification.** `node scripts/e2e-acceptance.mjs` **ten runs at 09:00-11:00 UTC** (QA's hour) at load ≥ 3, 17/17
each, the escape logged when taken; five more paired at `--jobs 2` with `leftovers`; `e2e:leftovers` ten runs (five at
`--jobs 2`), 6/6; `e2e:gardenmap`, `e2e:homedoor`, `e2e:phone`, `e2e:seedhouse` five runs each after the hop change,
green, zero stray-sheet log lines from `openStation` / `homedoor`'s closer. Unit: none (scripts).

**Acceptance criteria.** (1) acceptance 10/10 at QA's hour and 5/5 paired; (2) leftovers 10/10; (3) the four hop
suites 5/5 each, no stray sheet closed; (4) no check loosened, no timeout raised without a measured reason; (5) the
README records loads, times and which fallback ran. With AG merged, the combined QA can run R7's second `--jobs 2`
pass (owner default D6 says when the deploy gate may move; AG does not move it).

**Dependencies / conflicts.** `scripts/lib/phone.mjs` with nobody else in the slate. `scripts/e2e-blank.mjs` is LF's.

**Out of scope.** Moving the deploy gate to `--jobs 2` (R7: QA's measurement decides), `e2e-player` timing checks.

---

### AW. The almanac, honest and weekly: snowmen counted at their peak, the weekly Gazette line

**Value (community lead, for every reader of the Gazette).** The almanac's snowman number is public (the Gazette's
Almanac tab, any session) and today it counts **placements**: QA (AB-5) placed and removed one snowman five times and
the day's count went up by five; the per-profile `build` bucket (8, then 2 a second) is the only limit, so one player
can write thousands an hour into a number everyone reads as "snowmen built". AW makes it the **most snowmen standing
at once that day** — a number only real snowmen can raise, bounded by the world's own cap (60) — and adds the weekly
line deferred in cycle 12 (section 9): once a week the Gazette says, in counts only, "It snowed for 14 hours this week,
mostly on Thursday; at most five snowmen stood at once." It also takes the almanac's two small QA notes.

**Champion: community/moderation lead.** An unbounded public count that one person can drive is exactly what the
"real activity only" rule exists to prevent; it should not be in the first deploy that has the almanac (cycle 12's,
before 1 March). The weekly line has a spec already (cycle 12 decisions section 9) and is the one piece of winter news
the Gazette can print when few people are online at once.

**Objection: engineer.** "Peak loses 'went up': ten snowmen built one after another by ten people, never two at once,
read as 1." And "the Gazette is created before the almanac in `services.ts` (l.76 vs l.105), and its whole contract is
that every article cites events." **Answers adopted:** (a) the community lead accepts the trade: the number is
honest and bounded, and the label says what it is ("most at once"); counting each profile's additions (capped at 3 a
day) was weighed and rejected because guest profiles from one address make it farmable again (the `auth` bucket allows
hundreds a day) and it needs profile ids in a per-day store. (b) The weekly line follows the section 9 spec exactly:
`eventIds: []` is allowed for that one template (the Gazette panel already hides the source line for an empty list,
`GazettePanel.tsx` l.47), no issue is ever compiled for the line alone, and the almanac is handed to the Gazette after
both exist (a setter or a lazy getter in `services.ts`, not a reorder).

**Scope (files likely touched).** `server/src/weather/almanac.ts` (`noteChange` takes `added` and `removed`; a
standing count initialised from the building index at boot; per UTC day the peak, `max(peak, standing)`, the day's
start seeded with the snowmen already standing; `tallyVersion` bumps only when a peak rises, so a place/remove flood
no longer invalidates the cache; stored values clamped to `CONFIG.weather.snowmenPerWorld` on read — the key keeps
its name, `almanac:snowmen`, with the new meaning; a pure `weekSummary(days)` for the line), `server/src/services.ts`
(pass `removed` and a standing-count getter; hand the almanac to the Gazette), `server/src/gazette/index.ts`
(`compileIssue`: the first issue compiled after Monday 00:00 UTC whose ISO week is later than `almanac:weekLine`
gains one `weather_week` article from the finished days of the last ISO week; counts only, forced and off hours
excluded and never told as weather; no line when the week had no weather-on hours), `server/src/gazette/templates.ts`
(the `weather_week` template, section `by_the_numbers`, words for zero / one / many), `server/src/http/admin.ts`
(the compile handler l.150-170: an explicit period must satisfy `0 < start < end ≤ now + 1 day`, else
`ApiFailure('bad_request')` → 400; no period → `compileDue` as today), `client/src/ui/panels/AlmanacView.tsx` (legend
"Snowmen (most at once)", colophon l.241, aria text), `client/src/ui/panels/almanac.css` (at 844×390 the intro
shortens so the first day cell starts above the fold), tests `server/test/almanac.test.ts`,
`server/test/gazette.test.ts` (the `eventIds` invariant allows only `weather_week` to be empty), `scripts/e2e-almanac.mjs`
(check 3 adds a place / remove / place: still 1), README "Weather and seasons" and Not verified. **Not touched:**
`server/src/building/*` (listened to), `server/src/weather/overrideLog.ts`, `shared/src/protocol.ts`
(`AlmanacDay.snowmen` stays a number; only its doc comment changes, which is the one line AW may append there).

**Abuse cases.** A place/remove flood: the peak cannot rise above the snowmen actually standing (≤ 3 per profile, ≤ 60
in the world, `building/index.ts` l.1073-1083); the cache is not invalidated by it. Many guest profiles building at
once: they can raise the peak only to the number really standing, which every player can walk over and see.
`periodStart: 1e20`, negative, `NaN`, strings, `end < start`: 400, server healthy. The weekly line never names a
person and never counts a keeper-forced hour.

**Phone rules.** DOM only; the almanac tab at 390×844 and 844×390 (`elementFromPoint`: first day cell visible without
scrolling in both).

**Size.** S, 1.5 builder-days (peak 0.5, weekly line 0.6, compile 400 0.1, landscape 0.15, suite and probe 0.15).

**Risks.** A cycle 12 deploy live for some weeks before cycle 13 leaves placement counts in `almanac:snowmen` for up to
30 days: clamped to 60 on read, and shown as they are (the README says so). Gazette files are AW's alone this cycle.
`server/src/services.ts` is an always-full path (AW's merge runs every suite) and HB edits it too: AW merges first.

**Verification.** Unit: five place/remove of one snowman → the day's count 1; three profiles with three snowmen each →
9; a melt (removal) never lowers a stored peak; a day starting with 4 standing → 4; clamped stored values; the weekly
line once per ISO week, only in an issue that would exist anyway, zero / one / many words, forced and off hours
excluded, `eventIds: []` only for that template; compile 400 for each junk body. `npm run e2e:almanac` twice (its own
port). `QA_PROBE_PORT=<AW's port> node scripts/qa-probes-12.mjs --only ab` (AB-2 → 400, AB-5 → +0 after the first;
the probe's expectations updated, named in the brief).

**Acceptance criteria.** (1) AB-5 cannot raise a day's count above the snowmen standing at once; (2) the weekly line
appears in exactly one issue per ISO week when that week had weather-on hours and any issue at all, and in none
otherwise; (3) `POST /api/admin/gazette/compile {"periodStart":1e20}` → 400; (4) at 844×390 the first day cell is in
view when the tab opens; (5) `e2e:almanac` 5/5 twice; (6) no id, name or address in any response or article.

**Dependencies / conflicts.** `server/src/services.ts` with HB (AW first). Nothing else shared.

**Out of scope.** Rain statistics beyond hours, a garden count in the weekly line (the owner's own 16 February summary
has the garden numbers), an almanac before `almanac:since`.

---

### NJ. Nature that does not wait for the join: one layout, true culling, fewer phone draw calls

**Value (phone players, and every perf number after this).** Today the trees, rocks, bushes and ground cover a
player's phone draws depend on a race: whether the join snapshot (pieces and the cleared-plant set) arrived before
Nature built its meshes (backlog, PV's diagnosis). In the usual state 71 meshes whose every plant was cleared are still
drawn every frame — their bounding sphere was computed from zero-scaled matrices, radius 0 at the origin, which is in
the spawn view — and 55 partly cleared meshes have spheres stretched to the origin, so they are drawn when off screen.
The other state draws **370 calls instead of 548** in the default phone view. NJ makes the layout and culling the same
whichever arrives first, and lets the phone stop drawing what is not there. The committee expects the default phone
view to land well below 548, nearer the other state's 370, but the brief must measure it, not promise it.

**Champion: engineer.** Three causes, each in the code: (1) `makeInstanced` registers each slot (l.340), and
`registerNatureSlot` zero-scales an already-cleared id at once, **before** `computeBoundingSphere` (l.350); (2) the
ground-cover passes test `collidesAt` (l.467, l.508) against the default collision world, which includes the build's
dynamic layer and skips the cleared `disabled` set (`shared/src/collision.ts` `queryAll` l.182-187), so the grass's
very positions depend on the join; (3) the whole build, side effects included, runs inside `useMemo` (l.384-591), and
under the dev client's `StrictMode` (`main.tsx` l.12) React keeps the first result while the second call's meshes are
the ones registered — and the perf references are measured on the dev client. And the perf tooling is blind:
`perf:baseline`'s default compare copies the reference's non-build calls, and `baseline.json`'s corner and meadow
figures are an older tree's.

**Objection: world/art director.** "Two days nobody sees, and the grass moves." **Answer adopted:** the grass is placed
against the **static** island only (`createCollisionWorld()`'s fresh world: static colliders, no dynamic layer, nothing
disabled), so the layout is one fixed layout on every page; ground cover standing where a ground-level piece stands
is hidden by the rule that already hides the meadow's drift flowers under pieces (`MeadowDecor.tsx` `covered`
l.163, `syncDrifts` l.171), so no grass pokes through a floor — the only visible difference from today's usual state
is that a tuft comes back when a piece is removed. Screenshots of the Town Square, the meadow and a built street,
before and after, at noon, desktop and Pixel 7, for the art director's review. And it is the one proposal that may give
phones a measurable saving before spring.

**Scope (files likely touched).** `client/src/world/Nature.tsx` (bounding spheres from the true, unhidden matrices —
state-independent; ground cover against a static-only collision world created once; ground cover registered as
coverable slots; every registration and reset moved out of `useMemo` into a layout effect keyed on the built meshes,
idempotent, so the registered meshes are the drawn ones in dev and production alike), `client/src/world/natureMask.ts`
(a mesh whose every registered instance is hidden is not drawn — `visible = false` — and shown again when one comes
back; counts in the debug section), `client/src/world/MeadowDecor.tsx` (generalise the drift-slot cover rule to the
ground-cover slots, same `pieces.version` gate), new or extended `client/test/natureMask.test.ts` and a Nature build
test (spheres equal whatever the hidden set; layout identical with and without pieces), `scripts/perf-baseline.mjs`
(`natureState` l.469 reports the layout signature and "no drawn mesh is wholly hidden" instead of A / B; the default
compare fails on a nature-state difference instead of passing it), `docs/perf/baseline-tiers.json` and
`docs/perf/baseline.json` **re-recorded** (Q1) from three identical runs each, README "Rendering cost" (the new phone
rule numbers and the reason), every document that quotes 548 / 322 as the rule (decisions template, README). **Not
touched:** `shared/src/collision.ts` and every movement fixture (Nature is visual only; collision, the nav grid and
cleared rocks' colliders are unchanged), `client/src/build/*` (the build layer's own empty spheres in the "built before
the join" page are recorded as a follow-up row, not fixed here), shaders, materials.

**Abuse cases.** None (client rendering).

**Phone rules.** The point of it: **programs unchanged (48 / 38)**, calls expected down, nothing new compiled or drawn
in the first frame; a cover sweep runs only when `pieces.version` changes (measured in ms on tier phone with the
2,000-piece perf world, budget ≤ 4 ms per sweep).

**Size.** M, 2 builder-days (code 1; measurements, re-recorded references and shots 1).

**Risks.** The perf references and the "548 / 322" rule change in every document that quotes them (the vetter's
ruling, Q1, and one paragraph of README). Re-recording needs a quiet window (cycle 12 R14). A layout change moves
some grass in every screenshot-based suite: only `e2e:seasons` / `seasonlook` / `townseasons` sample ground colours;
each is run twice, and a pixel pin that moves is re-pinned with the measured reason, never widened.

**Verification.** Unit as above. `node scripts/perf-baseline.mjs --tier phone --phase deep_winter --compare-tiers` ten
times, five with four CPU burners (the conditions that produced state B in 6 of 15 views): every run the same layout
signature, no wholly hidden mesh drawn; `--tier safe`, summer, rain; `npm run perf:baseline` (default) matches the
re-recorded `baseline.json` in all four views; `e2e:build` / `e2e:build2` (clearing and restoring a plant draws and
hides it), `e2e:meadow`, `e2e:seasons`, `e2e:seasonlook`, `e2e:townseasons` twice each.

**Acceptance criteria.** (1) The same nature layout and spheres whether the join snapshot arrives before or after
Nature's build (forced both ways in a test, and in the burner runs); (2) no mesh with every instance hidden is drawn;
(3) programs 48 phone / 38 safe in every phase; (4) default-view calls at both tiers no higher than today's 548 / 322,
the measured figures written as the new reference with the per-mesh diff; (5) the default compare fails a run whose
nature state differs; (6) before/after shots reviewed.

**Dependencies / conflicts.** Shares nothing with the others in code. Its quiet window must not overlap AG's measured
runs. **Every perf number other briefs quote moves after NJ merges**: HB and SP measure against whatever reference is
current when they merge (NJ first in the merge order, or they re-measure after it).

**Out of scope.** The build layer's empty spheres (only in a page built before the join; a row), adaptive quality, a
production perf run (the harness uses the dev client; after NJ dev and production register the same meshes).

---

### HB. Home beds: plant your packet in your own flower bed; neighbours water it

**Value (regular builder, and every spring player).** The Seed House has six plots and one live plant per person;
a plant takes three watered days to bud, needs two different waterers to flower, and flowers for five days, so a plot
turns over about once a week. With even a dozen daily players in March, most packets will meet "Something is already
growing here." HB lets you plant today's packet in a **flower bed you built yourself** (SG's `flower_bed` piece, in the
catalog since cycle 11). It grows by the garden's own rules — including the one that makes it social: it flowers only
if at least two different people water it, so a friend has to come round. Walking up to your own bed with a packet
shows "Plant your crocus here"; walking up to anyone's planted bed shows "Water this bed". The Seed House stays the
place to take packets and to see the commons; homes become places people visit.

**Champion: regular builder.** The garden's next stage, without House 4's interior (SI is parked by D5) and without a
single new collider, catalog kind or movement change: the bed already exists, already collides, already follows the
seasons. It turns "come and see my house" into something to do there, all spring.

**Objection: engineer.** "A tap on a built piece is answered through `WorldRoom`'s routing (`interactions/index.ts`
l.413-419: station and home-door kinds 'never reach here'), and the activities service resolves only static stations
(`activities/index.ts` l.828-856). Both are off limits. And `GardenPayload` is sent to everyone." **Answers adopted:**
(a) no tap route: the bed's action is a **proximity chip** — a small toast in the existing stack, DOM only, shown while
the local player stands within reach of a bed it can act on (read from `runtime.localPlayer` and the build index, as
other HUD pieces read them) — and the chip sends the garden's **existing** messages (`C2S.gardenPlant` /
`gardenWater`, `plotId: "bed:<pieceId>"`), which the garden service already registers itself per room (not
`WorldRoom`); the server checks reach against its own player position, as for plots. (b) The payload gains an optional
`beds` list of **planted** beds only (stage and kind, `mine` / `wateredByMe` only in the viewer's own copy, exactly as
plots) — no owner id or name beyond what the build snapshot already shows for every piece; old clients ignore the field
and never send a bed id, so **no protocol version change**. (c) Size is honest: M, 3.5.

**Scope (files likely touched).** `server/src/garden/index.ts` (bed records in `world_kv` `garden:bed:<pieceId>` with
the same `PlotRecord` and `growPlot`; an index key `garden:beds` capped at `bedsMax` (proposed 200); plant: the bed's
`ownerId` or its `hostId` only, holding a packet, one live plant per profile across plots **and** beds; water: anyone
within the bed's footprint + the plot radius + `serverSlack` on the server, same space, once per profile per plant
per garden day; a bed piece removed (`building.onChange` `removed`) drops its record; first-bloom memory event as for
plots; refusals typed, `noteRateLimited` on the existing `garden` bucket), `server/src/services.ts` (pass the building
service's index and `onChange` to `createGarden`), `shared/src/protocol.ts` (append: `GardenPayload.beds?`, a
`GardenError` `'beds_full'` and `'not_yours'` with server texts; old clients fall back to `resultText`'s generic text),
`shared/src/config.ts` (`garden.bedsMax`, `HOME_BEDS` default on — or the constant in the garden module if the vetter
prefers to keep `config.ts` closed), `client/src/world/Garden.tsx` (raise the instance capacity to the six plots plus
the nearest planted beds, **same four meshes, same material, same calls**; a planted bed's plant drawn on the bed's
soil with GT's stage scale and marker peg), new `client/src/activities/BedChip.tsx` (the chip; one per nearest bed),
`client/src/activities/GardenPanel.tsx` (a short "Beds around the island: N planted, M need water" line in the seed
box sheet, counts only), `client/src/ui/Hud.tsx` (mount the chip in the toast stack), tests
`server/test/gardenBeds.test.ts`, `client/test/bedChip.test.ts`, new `scripts/e2e-homebeds.mjs` (≤ 5 checks), README
"The Seed House garden". **Not touched:** `server/src/rooms/*`, `server/src/interactions/*`, `server/src/activities/*`,
`server/src/building/*` (listened to only), `shared/src/building/*` (no new kind, no placement rule), `client/src/player/*`,
`client/src/build/*` (the bed piece's own look is unchanged), every movement fixture.

**Abuse cases.** Sybil watering (the existing profile-age rule for qualifying waterers; reach checked on the server);
planting in someone else's bed (`not_yours`); a bed placed and removed to farm blooms (the first-bloom event is once per
kind per season as today; removal drops the plant); 200 planted beds (`beds_full`, the index capped); a flood of
`bed:` ids that do not exist (`not_found`, rate-limited, counted by `noteRateLimited`); a bed inside a room (allowed;
"same space" applies); a moderator's build-ban (the garden already refuses build-banned players).

**Phone rules.** Programs and calls unchanged (the four garden meshes, instance count only; checked at tier phone and
safe); the chip checked with `elementFromPoint` at 390×844 and 844×390 against the joystick, action, jump and camera
buttons, the toasts, top bar and bottom nav; nothing new in the first frame (beds drawn after the first `S2C.garden`,
as plots).

**Size.** M, 3.5 builder-days (server 1.5, client drawing and chip 1, suite and probes 1).

**Risks.** Payload size: a planted-beds list of up to 200 short entries per push (coalesced, at most one a second) —
measured, and capped. A bed's own seasonal flowers around a real plant may read busy: shots at noon in early spring
and summer for the art director; the plant is drawn larger than the bed's own blooms (GT's scale). Rollback to cycle
12: bed records are ignored by the older server and the planters may plant again in a plot (stated in the deploy notes).
`server/src/services.ts` and `shared/src/protocol.ts` are always-full: HB's merge runs every suite.

**Verification.** Unit: plant only by owner or host; one live plant across plots and beds; growth and flowering exactly
as plots (the same `growPlot` table); water reach on the server; removal drops; cap; privacy (`mine` / `wateredByMe`
only in the viewer's copy; no planter or waterer id in any frame). `npm run e2e:homebeds` (port 2780) twice, desktop A
and Pixel 7 B, five checks: (1) A builds a flower bed, takes a packet, the chip plants it; B sees the seed in the bed;
(2) B walks to it, waters with the chip, sees "watered today"; A sees the same stage, no name; (3) B's chip at A's
empty bed offers nothing (not B's); B's forged plant request → `not_yours`; (4) A removes the bed → the plant is gone
for both, A may plant again; (5) layout at 390×844 and 844×390, zero console errors. Calendar runs at 2027-03-01 and
2027-04-01 (daffodil / tulip packets). Perf: default `perf:baseline` and `--tier phone|safe` unchanged; a garden view
with 60 planted beds: programs and calls equal.

**Acceptance criteria.** (1) The five checks green twice; (2) no new program or call at any tier; (3) every refusal
typed and rate-limited, `noteRateLimited` on floods; (4) no profile id or name added to any frame; (5) the cycle 12
client against the cycle 13 server: joins, sees the plots, never sees an error (QA's old-client check).

**Dependencies / conflicts.** `server/src/services.ts` with AW (AW first), `shared/src/protocol.ts` (append only, HB's
alone this cycle), `client/src/activities/GardenPanel.tsx` and `client/src/ui/Hud.tsx` with LF (LF first: small),
`server/src/garden/index.ts` with TG (TG first: one read-only `facts()` method). A new suite and port: the
preparatory commit C13-0 (below).

**Out of scope.** House 4's interior (SI), beds on upper storeys (level 0 only in this stage, like snowmen), a bed map
of the whole island, a new catalog kind, giving a packet to someone.

---

### LF. Little fixes players see: a result on the right plot, a notice that waits for the world, a corner left clear

**Value (new player, on a phone).** Three small things QA and TJ saw that a newcomer meets: (1) plant at plot 6, open
plot 2 from the bed map, and plot 2's sheet says "Planted…" (GB-5); (2) on a slow phone the "Running in simpler
graphics" notice closes itself 20 s after the HUD mounts, while the world is still being built, so the player may get
a few seconds to read it or tap Settings (TJ measured the tap at 16-17.4 s under load); (3) on a portrait phone the
rotate-left camera button draws over that notice's right end.

**Champion: new player.** Each is small, each is something a first-week player would notice, and each has a repro.
Fixing (2) also gives `e2e:blank` 10 its margin back without a wider bound.

**Objection: engineer.** "A 'world is drawing' signal is a new cross-cutting flag." **Answer adopted:** one field in
the gfx tier store the canvas already writes to (set once when the world canvas has drawn its first frames after
mount), read by `GfxNotice` only; plus a debug hold `holdGfxNotice` registered beside `holdControlsHint` (`Hud.tsx`
l.466) for the suite. No other component reads it.

**Scope (files likely touched).** `client/src/activities/GardenPanel.tsx` (`Result` l.24-33 shows a result only if it
arrived after this sheet was opened for this station — an opened-at time kept per station in the panel; no change to
`client/src/net/garden.ts`, an always-full path), `client/src/ui/Hud.tsx` (`GfxNotice` l.383-394: the 20 s start when
the world is drawing; `holdGfxNotice` debug query), `client/src/game/gfxTier.ts` and `client/src/game/GameCanvas.tsx`
(the one field and where it is set), `client/src/ui/ui.css` (portrait: the toast stack's right edge clears the
camera button column), tests `client/test/gardenResult.test.ts`, `client/test/gfxNotice.test.ts`,
`scripts/e2e-blank.mjs` (check 10 holds the notice; the rotate-left overlap becomes an assertion instead of a logged
nit), `scripts/qa-probes-12.mjs` (GB-5's expectation), README Not verified. **Not touched:** `client/src/ui/promptSlot.ts`,
`client/src/player/*`, server.

**Abuse cases.** None (client UI).

**Phone rules.** DOM only; `elementFromPoint` at 390×844, 412×915 and 844×390 for the notice against every control.

**Size.** S, 1 builder-day.

**Risks.** The toast stack's portrait width is pinned in `e2e:overlays` / `e2e:arrival` / `qa-phone-12`: re-pinned with
the reason, named in the brief. `client/src/game/*` may be on the gate's whole-game list (the brief checks
`suiteMap.mjs`).

**Verification.** Unit: a result from plot 6 never shows on plot 2's sheet; the notice's timer starts at the drawing
signal; the hold. `npm run e2e:blank` five times at load ≥ 6, 11/11, with the Settings tap's margin printed;
`npm run e2e:gardenmap`, `e2e:overlays`, `e2e:arrival` twice each; `qa-probes-12 --only gb` GB-5 PASS.

**Acceptance criteria.** (1) GB-5 passes; (2) the notice is on screen for 20 s of drawn world on an emulated phone
under load; (3) no point of the notice is under a camera button in portrait; (4) suites green as listed.

**Dependencies / conflicts.** `GardenPanel.tsx` and `Hud.tsx` with HB (LF merges first). `e2e-blank.mjs` with nobody.

**Out of scope.** The seed box's stand point (GB-2: no change needed), the notice's wording.

---

### TG. The garden in the island's news: a "Today" line and the Seed House as a gathering place

**Value (new player and community lead).** A first-time visitor sees "On the island today" for 16 seconds; it tells
them about visitors, the next gathering, the Gazette and the fountain, but never that there is a garden where people
water each other's plants. TG adds one honest line — "At the Seed House: 2 plants need water today · 1 in flower", or,
with nothing planted, "Free seed packets at the Seed House today" — and lets anyone post a gathering **at the Seed
House** ("Planting morning, Saturday 10:00"), which today's place list (Town Square, Café, Town Hall, Workshop,
waterfront, Cove Meadow, a home) does not offer.

**Champion: new player.** The garden's loop needs a second person; the Today card is the one place every newcomer
looks; a gathering is how people already agree to meet. Both are counts or player-written titles that the existing
moderation already covers.

**Objection: community/moderation lead.** "A cycle 12 tab open across the deploy shows a blank place name for a Seed
House gathering (`client/src/net/gatherings.ts` l.124 reads the old name table), and a fifth line makes the card taller
on phones — PL and TJ just pinned it." **Answers adopted:** the card keeps its current maximum of four lines (the
garden line takes the place before the Gazette's; the fountain's drops when five would show), so no layout pin moves;
the old tab's blank name is a vetter question (Q6): the committee's default is to accept it (the title still reads, the
update pill is up, only tabs open across the deploy) rather than bump the protocol and make every open tab reload.

**Scope (files likely touched).** `server/src/garden/index.ts` (a read-only `facts()` → `{ growing, thirsty, inFlower }`
over plots in service; "thirsty" = planted and not yet watered this garden day), `server/src/memory/today.ts` and
`server/src/http/api.ts` `todayFor` (one more source), `shared/src/today.ts` (`garden: {…} | null` and `TODAY_KEYS`),
`client/src/ui/TodayCard.tsx` (`todayLines`: the garden line, the four-line cap), `shared/src/gatherings.ts`
(`'seed_house'` appended to `GATHERING_PLACES` and its name), `server/src/gatherings/index.ts` (`inPlace` l.443: within
the garden's rectangle around `station_garden_box` and the plots), `client/src/net/gatherings.ts` (the map position for
`seed_house`: the seed box), `client/src/ui/panels/GatheringsPanel.tsx` (offered in the place list), tests
`server/test/today.test.ts`, `client/test/arrival.test.ts` (`todayLines`), `server/test/gatherings.test.ts`, README "Arriving" and
"Gatherings". **Not touched:** `client/src/ui/Hud.tsx`, `promptSlot.ts`.

**Abuse cases.** No new message (gatherings use the existing `C2S.gathering` with its rules: titles filtered, one per
profile, world cap); the Today line is aggregate counts with no id or name, cached 60 s like the rest; a garden paused
(`GARDEN_ENABLED=0`) → `garden: null`, no line.

**Phone rules.** DOM only; the card at its current maximum height at 390×844 and 844×390 (`e2e:arrival`, `e2e:overlays`
unchanged and green).

**Size.** S, 1.25 builder-days.

**Risks.** `client/src/net/gatherings.ts` is an always-full path (TG's merge runs every suite) — or the map position
moves into `GatheringsPanel.tsx` if the brief finds it can; the old-tab name (Q6).

**Verification.** Unit: the facts, the Today shape (exact keys), the line's words for 0 / 1 / many and the four-line cap,
`inPlace` for `seed_house`. `npm run e2e:arrival` and `e2e:gatherings` twice each (a Seed House gathering posted by A,
B told on its start, attendance counted while B stands at the plots); calendar run at 2027-03-01.

**Acceptance criteria.** (1) The garden line shows only true counts and only when the garden is on; (2) the card never
exceeds four lines; (3) a Seed House gathering's attendance counts players at the garden and nobody elsewhere in the
residential district; (4) no id or name in `/api/today`.

**Dependencies / conflicts.** `server/src/garden/index.ts` with HB (TG first, one method). Nothing else.

**Out of scope.** A garden column in the Gazette, per-player garden reminders.

---

### VT. Unit tests that hold under load (the 5 s timeouts)

**Value (every builder and every merge).** `npm test` runs on every gate, usually with three other builders on the
machine. README (Not verified) lists unit tests that hit vitest's default 5 s under heavy load — shared terrain,
meadow, margins, helpers, roof outline and `client/test/mapLabels.test.ts` — and the cycle 11 re-check lost a whole
`npm test` run to `shared/test/meadow.test.ts` AC3 at load 16.6 (15/15 alone). `vitest.config.ts` sets no
`testTimeout`. A red unit run under load costs a re-run of 5 minutes and doubt about the gate.

**Champion: engineer.** Half a day, measured, and every later cycle runs `npm test` many times.

**Objection: regular builder.** "Raising timeouts hides slow code." **Answer adopted:** no global timeout. Each named test
is first made cheaper where it can be (a shared cache, fewer sample points with the same assertions, as cycle 11 did for
`buildableOverlay`); only what stays above 2.5 s of CPU alone gets a per-file `testTimeout` with the measured CPU time
in a comment (R12's rule).

**Scope (files likely touched).** The named test files under `shared/test/` and `client/test/mapLabels.test.ts`, README
"Testing". **Not touched:** `vitest.config.ts` (no global change), product code.

**Abuse cases / phone rules.** None.

**Size.** S, 0.5 builder-day.

**Risks.** A cheaper fixture that tests less: each change keeps every assertion and its expected values.

**Verification.** `npm test` ten times with four CPU burners: zero timeouts; total time no more than 5 % above today's;
each changed file's CPU time before and after in the README.

**Acceptance criteria.** As above; no assertion removed, no expected value changed.

**Dependencies / conflicts.** None (test files only; if NJ adds a Nature test, it follows VT's rule).

**Out of scope.** `e2e-player` timing checks, the browser suites.

---

### SP. The Workshop's spring project: baskets and bunting for the Seed House

**Value (world/art director, and anyone who wants to make something with others).** The Workshop's project list ends
with the glazes; once they are done the work stations answer "Every project on the list is finished. More are
planned." (`server/src/activities/index.ts` l.595), the tinkerer says "Every project on the list is done. More are
coming." (`shared/src/activities.ts` `keeperLine`), and the lumber rack, anvil and kiln have nothing to do. SP appends one spring project, "Baskets
and bunting for the Seed House": three stages contributed by many people, as every project is, and when it is
finished, hanging baskets along House 4's front and a line of bunting over the garden path, the baskets following the
seasons like the town's window boxes.

**Champion: world/art director.** The only collective "make something together" mechanic the island has, aimed at the
place spring players will be; outcome render-only (no collider, no fixture, no new material), in the style of the
cycle 03 projects.

**Objection: engineer.** "Projects run in order; if the live world has not finished the glazes, nobody reaches this one
in spring, and nobody here knows where the live world is." **Answer adopted:** true, and ranked last for it. It costs
nothing if it waits in line; the owner can tell from his own world (owner question 4). If the vetter prefers, it is the
first proposal to drop.

**Scope (files likely touched).** `shared/src/activities.ts` (`PROJECTS`: one entry appended after `glazes`; no
`unlocks`), `client/src/activities/Outdoor.tsx` (the outcome geometry with `solidMaterial` / `staticPlantMaterial`,
the baskets' blooms tagged for the season look), a new `client/test/springProject.test.ts`, `scripts/e2e-activities.mjs` or a
project check (the outcome drawn once finished: `outdoorRendered`), shots, README "The Workshop". **Not touched:**
`server/src/activities/*` (the project list is data), colliders, `shared/src/world/*`.

**Abuse cases.** As every project: per-profile cooldown and daily share, distinct contributors, the profile-age rule.

**Phone rules.** Existing programs only; the outcome adds at most two draw calls in the garden view once finished (the
garden view's tier reference gains a documented variant for "finished", or the perf world keeps it unfinished).

**Size.** S, 1.5 builder-days.

**Risks.** Art (shots for review); a project that never comes up on the live world (above).

**Verification.** Unit: the list's order (the first seven unchanged), the outcome present only when finished. A browser
check with the project forced finished (the existing admin or env path for projects, if any; else a seeded `world_kv`
state): drawn on desktop and Pixel 7, programs equal at tier phone.

**Acceptance criteria.** Earlier projects untouched; outcome drawn only when finished; no new program; shots reviewed.

**Dependencies / conflicts.** None in code. After NJ (perf references).

**Out of scope.** Parallel or seasonal project tracks, unlocks, anything with a collider.

---

## Ranking and the argument

The committee ranked by: **does it protect the deploys and the first real players** (four deploys due before 1 March,
each gated by a full green pass; every public number must be honest before strangers read it), **does it fix
something players see this spring**, **does it make every later cycle cheaper**, then new content.

1. **AG (5-0).** The gate decides whether anything ships; a 50 % red check on it is the cycle's biggest risk. *Note (new
   player):* voted for it on condition it stays at 1.5 days.
2. **AW (4-1).** A public count anyone can inflate is a product-rule breach; it ships with the first deploy that has the
   almanac unless fixed. *Dissent (engineer):* would have taken only AB-5 and left the weekly line to a quiet cycle;
   the majority: the spec is written and the line is winter news that expires on 15 February.
3. **NJ (3-2).** The only proposal with a measured phone saving, and every perf comparison after it is truthful.
   *Dissent (world/art director, community lead):* "nothing a player sees"; settled by the screenshot review and by the
   art director's own point that the phone frame budget is what lets spring content be drawn at all.
4. **HB (3-2).** The spring feature: garden capacity and a reason to visit each other. *Dissent (engineer, community
   lead):* size and a new chip on the HUD; the majority: no route, room, fixture or catalog change, and the garden is
   the one loop that needs more than one person.
5. **LF (unanimous).** Three small, seen, reproduced things.
6. **TG (4-1).** *Dissent (community lead):* the old-tab name; settled by sending it to the vetter (Q6).
7. **VT (4-1).** *Dissent (regular builder):* "not a player thing"; half a day.
8. **SP (2-3, kept as the eighth).** The majority would not put it in the slate until the owner says where the live
   world's projects stand; it is written up so that, if he does, it is ready.

**Where the committee disagreed and how it settled.**
- *Peak versus placements for snowmen (AW).* The community lead wanted "snowmen built" kept with a per-profile daily cap;
  the engineer showed that guest profiles make it farmable and that it needs profile ids in a daily store. Settled on
  the peak, labelled "most at once" (owner question 3 covers the word, not the rule).
- *Whether NJ belongs in a spring cycle.* The art director asked for content instead; the engineer answered that every
  perf number after cycle 12 is in an unknown one of two states, and that the phone may draw ~30 % fewer calls. Settled
  3-2 with the screenshot review written into acceptance.
- *How HB's bed is used.* The regular builder wanted a tap on the bed, like any station; the engineer showed it needs
  `WorldRoom` routing. Settled on the proximity chip; the art director's condition: the chip uses the toast style and
  shows only within reach.
- *A frost tint v2 (WB-2).* The art director proposed a revised frost behind the existing switch (rime on the leaves, no
  pale heads). The others noted that cycle 13 will deploy after cycle 12 and after deep winter has mostly passed
  (15 February), so the owner could not judge it this winter. Parked to autumn 2027 (below), 4-1.
- *Raising the garden's capacity at the Seed House instead (more plots).* The new player preferred more commons plots;
  the engineer showed it needs land (`shared/src/building/protected.ts`, GT's parked "land back") or House 4 (SI).
  HB answers capacity without either.

## Recommended slate (about 11.25 builder-days)

| Merge order | Code | Size | Can start | Browser-heavy | Why this order |
|---|---|---|---|---|---|
| 0 | **C13-0** (orchestrator) | — | now | no | `scripts/e2e-all.mjs`, `scripts/lib/suiteMap.mjs`, `package.json`: the `homebeds` suite entry and map globs (`client/src/activities/BedChip.tsx` and `server/src/garden/**` to the garden suites), so no builder edits them. |
| 1 | **VT** | 0.5 | now | no | Test files only; steadies `npm test` for every later gate. |
| 2 | **LF** | 1 | now | light | Before HB (shares `GardenPanel.tsx`, `Hud.tsx`). |
| 3 | **AG** | 1.5 | now | yes (25 runs; QA's hour) | `scripts/lib/phone.mjs` is always-full: its gate runs every suite once, early. |
| 4 | **AW** | 1.5 | now | light | Before HB (shares `services.ts`). |
| 5 | **TG** | 1.25 | now | light | Before HB (shares `garden/index.ts`, one method). |
| 6 | **NJ** | 2 | now (code); measured runs in a quiet window | yes (burner runs, exclusive) | Re-records the references; HB then measures against the new ones. |
| 7 | **HB** | 3.5 | now (server and client code) | light-moderate (its suite) | Last: rebases on LF, AW, TG; its merge runs every suite (protocol, services). |
| (8) | **SP** | 1.5 | only if the owner says the glazes are done, or a slot frees | light | After NJ; independent of the rest. |

**Waves (4 CPUs: at most 4 builders, at most 2 Chromium-driving at once).** Wave 1 (day 0): **HB** (server and client
code, no browser until about day 2), **AG** (browser-heavy: its runs want the others' natural load, as QA's did, but
only one other Chromium driver at a time), **LF**, **AW**. Wave 2 (as LF and AW finish, about day 1-1.5): **TG**, **VT**,
**NJ** (code and unit tests). Wave 3: **NJ**'s measured runs in one exclusive quiet window (cycle 12 R14), then HB's
suite. Combined QA after HB merges: run A (`--jobs 1`, the deploy gate), run B (`--jobs 2`, R7's second pass), perf at
the new references, the old-client check against `<C12>`, calendar runs at 2027-03-01 and 2027-04-01.

**Ports (proposed, fresh block 2780-2789):** 2780 HB (`e2e:homebeds`), 2781 AW, 2782 AG, 2783-2784 NJ (perf), 2785 LF,
2786 TG, 2787 SP; 2788-2789 for the combined QA's probes and phones. VT runs no browser.

**No migration.** **No protocol version change** (stays 2). **No new C2S or S2C message type** (HB extends the
garden payload and accepts a new `plotId` form; TG extends a REST response). **New `world_kv` keys:**
`almanac:weekLine` (AW), `garden:bed:<pieceId>` and `garden:beds` (HB, capped). **Changed meaning:** `almanac:snowmen`
(AW, peaks).

**Shared files in the slate, and who goes second.**

| File | Candidates | Rule |
|---|---|---|
| `scripts/e2e-all.mjs`, `scripts/lib/suiteMap.mjs`, `package.json` | C13-0 only | orchestrator, once. |
| `scripts/lib/phone.mjs` | AG | always-full; AG's gate runs every suite. |
| `server/src/services.ts` | AW, HB | always-full; AW first, HB rebases. |
| `shared/src/protocol.ts` | HB (append), AW (one doc-comment line at most) | append-only; AW first. |
| `server/src/garden/index.ts` | TG (`facts()`), HB | TG first. |
| `client/src/activities/GardenPanel.tsx`, `client/src/ui/Hud.tsx` | LF, HB | LF first. |
| `client/src/ui/ui.css` | LF (portrait toasts), HB (the chip, if it needs a rule) | LF first. |
| `scripts/qa-probes-12.mjs` | AW (AB-2, AB-5), LF (GB-5) | each its own group. |
| `server/src/weather/almanac.ts`, `server/src/gazette/*`, `server/src/http/admin.ts`, `client/src/ui/panels/{AlmanacView.tsx,almanac.css}`, `scripts/e2e-almanac.mjs` | AW | — |
| `client/src/world/{Nature,MeadowDecor}.tsx`, `natureMask.ts`, `scripts/perf-baseline.mjs`, `docs/perf/*.json` | NJ | quiet window. |
| `client/src/world/Garden.tsx`, new `BedChip.tsx`, new `scripts/e2e-homebeds.mjs` | HB | — |
| `shared/src/{today,gatherings}.ts`, `server/src/{memory/today.ts,gatherings/index.ts}`, `server/src/http/api.ts`, `client/src/ui/TodayCard.tsx`, `client/src/net/gatherings.ts`, `GatheringsPanel.tsx` | TG | `client/src/net/**` always-full. |
| `scripts/e2e-acceptance.mjs`, `scripts/e2e-leftovers.mjs` | AG | — |
| `scripts/e2e-blank.mjs`, `client/src/game/{gfxTier.ts,GameCanvas.tsx}` | LF | — |
| `shared/src/activities.ts`, `client/src/activities/Outdoor.tsx` | SP | — |
| README, backlog, `docs/ARCHITECTURE.md` | all | own paragraphs / rows; keep both sides. |

**Never touched by the slate:** `server/src/rooms/*`, `server/src/persistence/*`, `server/src/moderation/*` (called
only), `server/src/interactions/*`, `server/src/activities/*`, `server/src/building/*` (listened to only),
`shared/src/{collision,levels,jump}.ts`, `shared/src/world/*`, `shared/src/building/*`, every movement fixture,
`client/src/player/*`, `client/src/build/*`, `client/src/world/{World,geom,materials}.ts(x)`, `fly.toml`,
`Dockerfile`, `docs/DEPLOY.md` (QA only). `shared/src/config.ts` only if the vetter lets HB put `bedsMax` there.

## Parked ideas (with reasons)

- **SI** House 4's interior (SD stage 2): **not proposed** (D5). It widens House 4's door collider and changes both
  level-0 movement fixtures, which only an owner or orchestrator ruling can allow. **What would unpark it:** the cycle 10
  deploy live for at least three weeks of garden use, and the owner's counts (16 February) or the server log showing
  the commons are full — e.g. `plot_taken` refusals on most garden days, or every plot planted for a week — *after*
  HB's home beds are live (if beds absorb the demand, SI is a look, not a need); then the fixture ruling (cycle 11's
  starting proposal: every direct change within 1.5 m of the removed collider span).
- **WB-2, a frost tint that reads as frost** (rime-blue on the leaves and sprigs, dark seed heads instead of pale
  tufts, behind the existing `?winterBeds=frost` switch, default unchanged): parked to **autumn 2027**. Cycle 13 deploys
  after cycle 12, at best in late February, when deep winter (to 15 February) is over, so the owner could not judge it
  on his phone this winter. Meanwhile D1 stands: the owner looks at cycle 12's frost on his phone if he wishes; QA's
  review already says it reads as white flowers.
- **"Leave your packet in the box for a neighbour."** Weighed for the spring slate: a profile with a growing plant
  wastes its daily packet. But with one live plant per profile, the only gain for the taker is a different kind; not
  worth a new message. Reconsider if HB's beds are live and players ask to grow more than one plant.
- **Kites on the meadow hill, a maypole in the square.** Both need per-player state in the room (kites) or a collider in
  the Town Square (maypole): `server/src/rooms/*` and the movement fixtures. Not this cycle.
- **Spring birds (swallows, song).** Life meshes add calls in views the references compare, in the same cycle NJ
  re-records them; after NJ, as art.
- **A higher `auth` refill for shared addresses:** D4 stands until a real report.
- **The seed box's stand point (GB-2):** no change needed (QA's note).
- **HI** Hello, newcomer and **KS** Keepsakes: still wait for real use.
- **RP** Repaint: still needs a persistence ruling.
- **SF** Snowball fights: November 2027.
- **The build layer's empty spheres in a page built before the join** (PV's state B: root 907-instance meshes and lamp
  halos): measured only in that state; NJ removes Nature's share; a row for after NJ.
- **Considered and rejected:** making the deploy gate `--jobs 2` inside AG (QA's measurement, R7), a garden count in the
  weekly line (the owner's summary has it), more commons plots (land or SI), a protocol bump for TG's place name (every
  open tab would reload for one gathering label; Q6).

## Calendar (today is Thursday 10 December 2026)

- **About 17-21 December.** Cycle 13 merges; combined QA before or just after the holidays.
- **20 December.** The owner's latest recommended date for the cycle 10 deploy (unchanged; nothing here blocks it).
- **7 January.** Festive period over; take-down note.
- **By 8 February.** Cycle 11 deploy (separately).
- **15 February.** Deep winter ends (AW's weekly line has fewer snow weeks to tell after this; the peak rule matters
  as soon as the almanac is live, i.e. with the cycle 12 deploy).
- **Before 1 March.** Cycle 12 deploy, then cycle 13 (owner question 1): HB's beds, TG's line and gathering place,
  LF's fixes and AW's honest count are spring-ready only if cycle 13 is live by then. The combined QA runs `homebeds`,
  `almanac`, `gardenmap`, `seedhouse`, `springgarden`, `townseasons` at 2027-03-01 and 2027-04-01 10:00 UTC.
- **1 March / 1 April.** Daffodils and crocuses, then tulips: the first spring of real garden players.
- **16 February (owner).** The counts-only summary (cycle 10 R4): this is also SI's evidence.

## Questions for the vetter

1. **NJ's references.** May NJ re-record `docs/perf/baseline-tiers.json` **and** `docs/perf/baseline.json` (never
   touched in cycle 12, rule 9) from three identical runs each after its fix, and change the phone rule's numbers
   (48 / 548, 38 / 322) in README and future briefs to the measured ones? *Recommended:* yes, in NJ's quiet window,
   with the per-mesh diff committed; programs must not change.
2. **AW's count.** The almanac's `snowmen` becomes the day's peak standing ("most at once"), clamped to
   `snowmenPerWorld` on read, key unchanged. *Recommended:* yes; the owner may only change the label (owner question 3).
3. **AW's fifth key.** `almanac:weekLine` (one ISO week string) beyond cycle 12 R2's four. *Recommended:* allow.
4. **AG and `scripts/lib/phone.mjs`.** An always-full path; AG's change is the final re-pick in `hop`.
   *Recommended:* allow, AG merges early so its full gate is the cycle's first.
5. **HB's surface.** `server/src/services.ts` (pass the building service to the garden), an append to
   `shared/src/protocol.ts` (`GardenPayload.beds?`, two `GardenError` values), `bedsMax` in `shared/src/config.ts` or
   in the garden module; a HUD chip mounted in `client/src/ui/Hud.tsx`. *Recommended:* allow all; `bedsMax` in the
   garden module so `config.ts` stays closed.
6. **TG's place name on an old tab.** A cycle 12 tab open across the cycle 13 deploy shows an empty place name for a
   Seed House gathering until it reloads. Accept, or bump the protocol (every open tab gets the Reload card)?
   *Recommended:* accept; QA's old-client check records what the old tab shows.
7. **C13-0.** The orchestrator lands the `homebeds` suite entry, map globs and `package.json` script before any merge,
   as C12-0 did. *Recommended:* yes.
8. **SP.** Keep it out of the slate unless the owner says the live world has finished the glazes (owner question 4) or
   a slot frees. *Recommended:* as stated.
9. **R7's second `--jobs 2` pass.** After AG, the combined QA runs run B again; if it is green with no `--jobs 1`-only
   failure, may the deploy gate move to `--jobs 2` (D6)? *Recommended:* yes, as R7 wrote it.

## Questions for the owner (only what is yours; each has a reversible default)

| # | Question | Default if you do not answer | How to revert |
|---|---|---|---|
| 1 | **Deploys.** Four separate deploys before 1 March (cycle 10 by 20 December, 11 by 8 February, 12 after it, then 13), or cycle 12 and 13 together? | **Separate, cycle 13 last, before 1 March** (each verified on its own, as cycle 12 R3). | Deploy the later verified commit instead; nothing in cycle 13 needs the cycle 12 deploy to have happened first, but QA verifies them in order. |
| 2 | **Home beds (HB).** Should people be able to plant packets in their own flower beds, and should anyone be able to water them? | **On** for everyone. | `HOME_BEDS` off in the garden module (one line, a deploy): the chip and bed planting disappear; planted beds stay stored and come back if switched on. |
| 3 | **The almanac's snowman words.** "Most at once" (what the number now is). | **"Snowmen (most at once)."** | One string in `AlmanacView.tsx` (the rule stays the peak). |
| 4 | **The live world's Workshop.** Has the island finished the glazes project? (Admin page, or the tinkerer's line.) Only you can see the live world. | **SP stays out of the slate.** | Tell the next cycle; SP is written up. |
| 5 | **A real-phone look after the cycle 13 deploy.** On your Pixel at noon: the meadow and the square (NJ: grass, rocks, cleared plants), a home bed with the chip, the Today card's garden line. | Judged from SwiftShader screenshots only. | — |

**Money:** none in the slate. **Secrets:** none new. **New external services:** none. **Environment (not money):**
`libegl` / Mesa EGL packages only if you want the faster headless renderer row.
