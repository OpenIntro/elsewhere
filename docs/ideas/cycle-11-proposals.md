# Cycle 11 — Ideas committee proposals

Date: 2026-12-05. Read-only pass on the integration tree `e9ee50a` ("Merge branch 'cycle10-sd'"), which holds all
of cycle 10 (TS, MQ, MM, SL, SD) on top of cycles 08 and 09. Nothing was built, tested or launched: a QA worker has
the machine (the cycle 10 combined QA), so the committee kept to reading code, `git log` and the documents. **The
cycle 10 combined QA has not reported.** What this file says about cycle 10 comes from the code, the README, the
decisions file and the cycle 10 builders' observations passed on by the orchestrator. If QA finds something that
changes a candidate below, the vetter must re-check that candidate.

Sources:
- `docs/ideas/README.md` (process, product rules), `docs/ideas/backlog.md` (every open proposed / deferred / parked
  row), `docs/ideas/cycle-10-proposals.md` (format; SG, PO, AL as proposed), `docs/ideas/cycle-10-decisions.md`
  (sections 1, 3, 4, 8, 9, 10; R5-R7 bind SG and SD stage 2), README "The Seed House garden", "Weather and seasons",
  "Testing" ("Test render profile and timings") and "Not verified / known limitations" (the cycle 10 entries for SL,
  SD, MQ, MM);
- code read to size the work:
  - shared: `building/catalog.ts` (`PIECE_KINDS` ends at `'snowman'` l.82; `planter` l.359 with `FLOWERS` variants
    l.217), `building/protected.ts` (`interactableMargin` l.112, every interactable a 2.2 m build circle l.133,
    `buildableAtWith` l.157), `building/validate.ts` (mount rules l.246, l.424), `activities.ts` (`gardenStations()`
    l.108-123: box radius 1.6, plots radius 1.1), `world/interactables.ts` (outdoor branch l.311-313),
    `world/buildings.ts` (closed cottage `doorWidth: 1.05` l.78, `postHouse()` l.94-98 with its terrain pad),
    `config.ts` (`matchmake` l.91, `matchmakeBurst` l.97), `weather.ts` (`snowCoverAt` l.120, `wetnessAt` l.142,
    `seasonPhaseAt` l.226);
  - server: `garden/index.ts` (covered-plot check at load only, l.398-415; `PIECE_CLEARANCE` l.69), `services.ts`
    (`createGarden` gets no `building`, l.112-113), `building/index.ts` (`onChange` l.203-204, used by homes),
    `env.ts` (`GARDEN_DAY_MS_MIN = 60_000` l.176), `http/addressLimits.ts` (`takeMatchmake` l.52-56: both buckets
    taken on every POST), `moderation/rateLimit.ts` (`take` l.12-26: a refused bucket is not spent, the other one is),
    `weather/overrideLog.ts`, `gazette/templates.ts`;
  - client: `world/arch/kit.ts` (`flowerBox` l.197-207, `flowerPatch` l.536-545), `world/arch/decor.ts` (the flower
    cart l.43-55), `world/arch/buildings.ts` (window boxes on every cottage, l.125, 181, 401-402; `flowerBox(B, 0.01)`
    "keeps RNG streams stable across variants" l.479), `world/arch/{walkin,props,dressing}.ts` (more beds and
    boxes), `world/Architecture.tsx` (one `GeoBuilder` per chunk key, merged per bucket), `world/geom.ts` (`AddOpts`
    l.169, `GeoBuilder.add` l.250), `world/seasonLook.ts` (`MASK` l.172, `registerSeasonTemplate` l.550,
    `seasonLookFrame` l.582, `SEASON_CHUNK_MS` l.560), `world/Nature.tsx` (the template registration l.378),
    `world/Terrain.tsx` (paving palette l.73-86), `world/Garden.tsx` (`PLANT_SCALE = 1.45` l.54, beds drawn at the
    station spot l.73-74, four meshes on `barkMaterial`), `activities/GardenPanel.tsx`, `build/meshes.ts` (`planter`
    l.331-341), `build/seasonalMeshes.ts`, `build/BuildLayer.tsx` (no phase input today), `player/navigation.ts`
    (`walkToInteract` l.627-637: walks to the station position, stops at radius − 0.35; read only),
    `net/connection.ts` (`isTransient` l.66, `REJOIN_BACKOFF` l.72), `ui/Hud.tsx` (`LocationCard` l.537),
    `ui/promptSlot.ts`, `ui/TodayCard.tsx`, `ui/GatheringToast.tsx`, `ui/CustomizationScreen.tsx` (action bar l.281),
    `ui/panels/MapPanel.tsx` (gathering labels already go through `placeLabels`, l.184-195), `ui/panels/GazettePanel.tsx`;
  - scripts: `scripts/e2e-all.mjs` (46 suites in `SUITES`, `--jobs N`), `scripts/e2e-seedhouse.mjs` (a 22 s staging
    boot l.389-397, a seven-garden-day loop l.501-536, `nextDay()` l.172), `scripts/perf-baseline.mjs` (header:
    what it records), `scripts/rerecord-movement-fixtures.mjs` (the cycle 07 MF procedure: only collider
    *additions* can be vouched for), every `scripts/*.mjs` port default (free: 2727-2729, 2733-2739).

Format as in cycles 06-10: sizes are for one builder, **S ≤ 1.5 builder-days, M 2-4, L 5+**. Each candidate gets
at most one browser suite of ≤ 5 checks (desktop + Pixel 7 touch, `launchBrowser`), on free ports (proposed:
**2727 TQ, 2728 SG, 2729 GT, 2733 PO, 2734 AL, 2735 SI**). Every candidate keeps the binding rules of cycle 10
section 3: server authority, validated and moderated player text, authentication and a per-profile rate limit (with
`noteRateLimited`) on any new client message, no secrets in the client, no simulated players or activity, no paid
or external service, one machine and one process, no migration, desktop and phone, no profile id sent to other
clients, and on the `phone` and `safe` tiers no new shader program, no new real-time light and nothing new in the
first frame. Perf baseline (cycle 10 R16): **programs 48 phone / 38 safe; draw calls 548 / 322** in the default
view (but see "Where we are": the phone run has been seen in a second state).

## Where we are

**What cycle 10 delivered (merged on the integration branch, `e9ee50a`).**
- **TS** steadied the suites: the hop helper must make progress and says why it gives up, `build2` 12's last leg
  walks by keyboard, `e2e-ui` walks roof-aware, one central rule stops an outer `SEASON_PHASE_FORCE` leaking into
  suites that name a season, load-clients bots rejoin after a restart.
- **MQ**: gathering reports per profile; a seat-burst guard (`matchmakeBurst` 10, then one per 2 s, per address);
  a log of weather overrides (`world_kv` `weather:overrides`, last 20 in `GET /api/admin/weather`).
- **MM**: a memory line in the disk report and the daily log, a weekly peak kept across restarts, the backup
  guard scaled to the machine, and a Gazette that reads the whole week in pages.
- **SL**: a cool winter (one constant, `WINTER_LOOK`), winter light, snowdrops you can see, a green spring, rain you
  can see at noon.
- **SD**: the Seed House garden, stage 1: a seed box and six shared plots in front of House 4 (outdoor stations,
  no colliders), one packet a day, blooms need two different waterers, a counts-only Gazette line.

**Live versus undeployed.** The owner deploys by hand and **has deployed neither cycle 09 nor cycle 10**. Live is
still the winter release (cycle 08 / 08w). So none of VR (reload pill), TD (take down holiday pieces), DW (disk and
backups), TW / RA (seasons, rain), MQ, MM, SL or SD has had a single real player. Every "after real use" condition
in the backlog (HI, KS, SD stage 2, R2's memory reading, R4's mid-February summary) is still waiting on a deploy, not
on time. The dated needs from cycle 10 stand: **TD live before 7 January** (the Town Square decorations go then),
**SL before 15 February** (snowdrops), **SD and MM before 1 March** (spring packets, rain, a week of memory numbers).

**The calendar.** Today is 5 December; a cycle takes about a week, so cycle 11 merges around mid-December and
cycles 12-16 still come before March. The land is in `deep_winter` until 15 February, `late_winter` until
1 March (snowdrops), `early_spring` in March, `spring` April-May. **Winter is what players see now and for the
next ten weeks.**

**What the cycle 10 builders saw (not yet in any document).**
- **The Town Square blooms all year.** The square's flower beds, the flower cart and every window box are merged
  into the town's building geometry (`client/src/world/arch/kit.ts` `flowerBox` / `flowerPatch`, built into
  `Architecture.tsx`'s chunks), so they show summer flowers in deep winter, under snow, and SL could not change
  them. The square's paving barely changes with the seasons either (SL's README note: the paving takes the lawn's
  tint but barely shows it). This is the spawn view, so it is the first thing every player sees all winter.
- **The garden is hard to read on a phone.** Seeds and sprouts are small at the default phone zoom; standing on a
  bed hides its plant; a plot covered by a piece built after start-up stays in service until a restart; the
  garden's protected margins took about **21 m²** of buildable land near House 4.
- **The perf baseline comes up in two states on the phone tier**: the reference (48 programs / 548 calls) and a
  "reduced" one (~370 calls). QA is investigating; **the cause is unknown** and this committee does not guess it
  as fact (hypotheses are in "Risks found by reading the code").
- **Suites are slow.** `e2e:seedhouse` takes about **18 minutes** (most of it waiting for one-minute garden days);
  `e2e:all` takes about **3 hours** on this machine (46 suites, one at a time), and every merge gate pays for it.
- **The seat-burst guard** makes more than 10 joins in a moment from one shared address (a school, a carrier
  NAT) wait; not verified behind the real Fly proxy.

**Still parked from cycle 10, considered below on their merits:** SG (garden pieces for spring, first in line,
catalog rule R6 already ruled), PO (phone overlays, with the place-name banner over a toast), AL (the almanac),
SD stage 2 (House 4's interior, needs a movement-fixture ruling).

**Unverified, and still so.** Real phones beyond the owner's Pixel impressions of the winter release; WebKit /
iPhone never; the live machine's memory; real Postgres; whether anyone waters anyone else's plant. **No player
feedback and no live numbers reach this committee** (all behind the admin token, and the new code is not live).

## Candidates

| Rank | Code | Name | Type | Size (builder-days) | Champion → objector | Needs owner |
|---|---|---|---|---|---|---|
| 1 | **TQ** | The town through the seasons: beds, cart and window boxes follow the calendar | update | M (2.5) | world/art director → engineer | taste default (Q2) |
| 2 | **GT** | Garden you can read: bigger plants, beds you don't stand on, live covered plots, land back | update | M (2) | new player → engineer | no |
| 3 | **ST** | Shorter merge checks: a 6-minute seed house suite and an affected-suites gate | maintenance | M (2.5) | engineer → community/moderation lead | no (vetter ruling) |
| 4 | **SG** | Garden pieces for spring: flower bed and window box; planters rest in winter | new feature (building) | M (3) | regular builder → engineer | no |
| 5 | **PO** | Phone overlays that leave you visible (and no banner over a toast) | update | S (1.5) | new player → engineer | no |
| 6 | **PB** | A perf baseline that explains itself (the two phone states) | performance | S (1) | engineer → world/art director | no |
| 7 | **AL** | The island almanac (winter first: snow days and snowmen) | new feature | M (2) | community/moderation lead → new player | no |
| 8 | **SI** | The Seed House opens: House 4's interior (SD stage 2) | new feature | M-L (4.5) | world/art director → engineer and community lead | **yes: movement fixtures (Q1)** |

Mix: three new features (SG, AL, SI), three updates (TQ, GT, PO), two performance / maintenance (ST, PB).

Held and not re-proposed (see "Parked ideas"): **HI** newcomer leaf, **KS** keepsakes, **RP** repaint, **SH** shop
hours, **SF** snowball fights, adaptive quality, the faster headless renderer.

---

### TQ. The town through the seasons: beds, cart and window boxes follow the calendar

**Pitch (new player, in December).** I arrive in the Town Square on a grey December noon. The flower cart holds
evergreen sprigs and a few red berries; the window boxes along the cottages are dark leaves and bare soil; the beds
round the square are mulched brown with a sprinkle of frost. In late February the same beds are dotted with white
snowdrops, in March with yellow and purple crocuses and daffodils, in April with tulips; in July they are today's
summer flowers again, in October asters. The square's paving is a little paler with frost in deep winter and darker
when it rains. Nothing new to learn: the town simply stops pretending it is July.

**Champion: world/art director.** The square is the spawn view and the most photographed place; SL made the land
cold and the square stayed in summer, which now reads as a mistake ("flowers in the snow"). It is the cheapest
fix with the widest audience, and it matters for the ten weeks of winter ahead.

**Objection: engineer.** The flowers are not templates but a few hundred tiny spheres merged into each town chunk's
vertex buffers, with colours baked at build time, across five builder files (`kit.ts`, `decor.ts`, `buildings.ts`,
`walkin.ts`, `props.ts`, `dressing.ts`). Every `B.random()` call drives the look of everything built after it in that
chunk (`buildings.ts` l.479 keeps a dummy `flowerBox(B, 0.01)` for exactly that reason), so a careless edit
reshuffles every cottage. And uploading whole town chunk colour buffers on a phone is not free. **Answer adopted:**
tag, do not restructure: the petal and leaf spheres get a tag that consumes no randomness, and the recolour reuses
TW's chunked template machinery (one upload per chunk per look step, `SEASON_CHUNK_MS`), recorded in the brief as
hard constraints with tests (positions hash and every untagged vertex colour identical).

**How it works (client only).**
- **Tag the bloom vertices** (`client/src/world/geom.ts`): `AddOpts` gains `tag?: 'bloom' | 'bloomLeaf'`; `GeoBuilder`
  records, per bucket, the vertex ranges added with a tag (no `random()` call, no change to positions, colours,
  jitter or order). `kit.ts` `flowerBox` and `flowerPatch` tag their petal spheres `bloom` and leaf spheres
  `bloomLeaf`; `decor.ts`'s flower cart uses `flowerPatch` already. The other callers (`buildings.ts`, `walkin.ts`,
  `props.ts`, `dressing.ts`) change nothing: they inherit the tags.
- **Register the town as season templates** (`client/src/world/Architecture.tsx`, `client/src/world/seasonLook.ts`):
  each built chunk with tagged ranges registers its colour attribute through the existing `registerSeasonTemplate`
  with a mask built from the ranges (`MASK` gains `bloom` and `bloomLeaf`, appended). `templateLook` gains the
  town's bloom look by phase.
- **Interface commit TQ-0** (new `client/src/world/bloomLook.ts`, first half day): `bloomStage(phase, progress)` →
  `'bare' | 'snowdrop' | 'crocus' | 'daffodil' | 'tulip' | 'summer' | 'aster'` and `bloomPalette(stage)` →
  petal colours plus a resting-leaf colour. Pure, unit-tested. TQ uses it for the town; **SG uses it for the new
  pieces and the planter rest**, so town and pieces always agree.
- **Deep winter**: petals take a dark evergreen with a few berry-red ones (a deterministic share by vertex range
  index), leaves darken; **late winter**: white; **early spring**: crocus purple / daffodil yellow; **spring**:
  tulip reds and pinks; **summer**: the baked colours exactly; **autumn**: aster purples. Under snow cover the
  existing snow painter already whitens the ground around them; the cart and boxes are above it.
- **Paving** (`client/src/world/snowCover.ts` `GroundLook` / `client/src/world/Terrain.tsx` paving data): give the
  paved cells their own, weaker share of the frost and wet tints (today they take the lawn's tint at a share that
  barely shows). Optional inside the brief; dropped first if it costs more than half a day.
- One switch: `TOWN_BLOOMS: 'seasonal' | 'summer'` in `bloomLook.ts`; `'summer'` restores today's look bit for bit
  (the owner's taste veto, owner question 2).
- Server, shared, protocol: nothing.

**Abuse cases.** None (no input; the season is the server's).

**Phone rules.** Zero new programs, meshes, draw calls or triangles: colour values only, uploaded in chunks on a
look step, never in the first frame (looks apply after the first weather payload, as TW's). The upload size per
step is measured on `phone` (the town's merged colour buffers) and must stay inside TW's per-frame budget.

**Size.** M, about 2.5 builder-days (tags and TQ-0 0.5, registration and look tables 1, paving 0.5, screenshots by
phase at noon, desktop and Pixel 7, 0.5).

**Risks.**
- **RNG streams.** A tag that calls `random()` reshuffles every later piece of a chunk. Test: the merged positions
  hash of every chunk equals the cycle 10 hash, and every untagged vertex colour is identical.
- **Size of the uploads** on a phone (whole chunk colour arrays). Chunked by TW's rule; if one chunk is too large,
  the bloom ranges are uploaded with `updateRanges` (three 0.187 supports partial attribute updates) instead of the
  whole buffer.
- **Taste.** "Berries" can read as Christmas decorations after 7 January. The palette is a table; the review set
  is a deep-winter noon, a late-winter noon, a spring noon and a summer noon of the square, desktop and phone.

**Dependencies.** None. Provides TQ-0 to SG. Shares `seasonLook.ts` with nobody else in the slate.

**Interface commit.** TQ-0 (`bloomLook.ts`: `bloomStage`, `bloomPalette`, `TOWN_BLOOMS`).

**Suite** (`e2e:townseasons`, port 2727, admin phase override):
1. Desktop `deep_winter` noon: a pixel-free check through `snapshot().seasonLook.town` (bloom ranges registered,
   stage `bare`, colour hash of the bloom ranges ≠ summer's); programs equal the `summer` run.
2. `late_winter` → stage `snowdrop`; `spring` p 0.3 → `tulip`.
3. `summer`: every town chunk's colour hash equals the baked hash; positions hash unchanged in every phase.
4. Pixel 7 at `deep_winter`: draw calls within the baseline, no context loss, look applied after the first frame.
5. Zero console errors on both pages.

**Out of scope.** New flower geometry, the fountain, trees in the square, the holiday decorations (they go on
7 January as today), snow on the cart.

**Needs owner.** A taste default only (question 2); nothing blocks building.

---

### GT. Garden you can read: bigger plants, beds you don't stand on, live covered plots, land back

**Pitch (new player, on a phone).** At the Seed House I can see at a glance which plots hold something: a planted
seed shows a small mound with a wooden marker in the packet's colour, sprouts are a clear green tuft, buds stand
up. When I tap a plot I stop in front of its bed, not on it, so my character does not hide what I came to see.
If someone builds a bench over a plot, that plot quietly leaves service at once (and comes back when the bench
goes), instead of waiting for a restart. And builders get back part of the land the garden took.

**Champion: new player.** SD's garden has not met a real player yet. If its first real players cannot see their
seed on a phone, or hide their plant by standing on it, the "plant now, someone else waters later" loop fails
silently. These are four small defects found by its own builder; fixing them before the first deploy costs far
less than learning it from an empty garden.

**Objection: engineer.** Two of the four touch rules: giving land back changes `shared/src/building/protected.ts`
(never-touch without a ruling) and the live covered-plot check adds a dependency from the garden on the building
service. **Answers adopted:** the land change is a per-station margin for garden stations only, proven to change
no other cell of the buildable grid and no clearable nature (NATURE_MARGINS untouched); the covered check uses the
existing `building.onChange` subscription (as homes does), with no new message.

**How it works.**
- **Readable plants** (`client/src/world/Garden.tsx`): a seed draws as a soil mound plus a short marker peg whose
  tag takes the kind's head colour; sprouts and buds are larger (a per-stage scale table; the `phone` tier gets
  ×1.25 on top, a CPU matrix change). **Every new shape lives inside one of the existing templates** (the peg in
  the bud template, scaled per stage), so the garden stays at ≤ 4 draw calls and ≤ 2,000 triangles on
  `barkMaterial` (no new material, no new program).
- **Beds you stand in front of** (`Garden.tsx` only): the bed and its plants are drawn about 0.5 m behind the
  station position along the plot's yaw, so the walk-to point (`walkToInteract` stops at radius − 0.35 from the
  station position) is at the bed's front edge, not on the soil. The server's reach check (station position +
  1.1 m + slack) still covers the whole bed. Beds are non-solid, so collision, navigation and the fixtures do not
  change. A unit test keeps every drawn bed ≥ 0.3 m from fences (`DECOR`/`FENCES`), path edges and the other beds;
  if no offset passes, the brief falls back to a taller rim and stage words in the plot's prompt panel.
- **Live covered plots** (`server/src/garden/index.ts`, `server/src/services.ts`): `createGarden` receives
  `building` (one argument in `services.ts`) and subscribes to `building.onChange`; on each change it re-runs the
  existing `covered()` test for the seven stations against the changed piece (and on removal against the remaining
  pieces), updates `inService`, and sends the coalesced `S2C.garden` (the existing 1 s coalescing). A plant in a
  plot that leaves service is kept in `world_kv` and shown again when the plot returns; its wither clock pauses
  while out of service (the plot cannot be watered). A covered seed box pauses packets as at boot.
- **Land back** (`shared/src/building/protected.ts`, ruling needed): garden stations get their own build margin
  under the cycle 04 Brief G rule for their radii (plot 1.1 m, box 1.6 m; expected ≈ 1.3-1.4 m instead of 2.2 m),
  keyed by station id prefix or an optional `buildMargin` on `StationDef` (`shared/src/activities.ts`, appended
  optional field). `NATURE_MARGINS` (clearing) unchanged. The brief reports the buildable area recovered
  (expected about half of the 21 m²) and proves no cell outside the garden's circles changes.
- Shared protocol: nothing new (the plot views already carry stage and kind).

**Abuse cases.** A builder parks a piece on a plot to remove a plant: the plant is kept and comes back when the piece
goes; a piece cannot be placed inside the new, smaller margin either. A builder toggles a piece on and off a plot
to spam garden broadcasts: bounded by the building rate limit and the 1 s coalescing. No ids sent; the out-of-service
state is anonymous ("this plot is resting").

**Phone rules.** Unchanged budget (≤ 4 calls, ≤ 2,000 triangles, zero programs, nothing before the first
`S2C.garden`); the phone scale is CPU only.

**Size.** M, about 2 builder-days (plants and bed offset 0.75, live covered plots 0.5, land margin and its proofs
0.5, suite 0.25).

**Risks.**
- **The land margin** is a world rule: pins in `shared/test/margins.test.ts` and `gardenStations.test.ts` must be
  extended, not loosened; the existing pieces are never moved.
- **Wither clock while resting** changes SD's growth rule slightly; unit-tested on an injected clock.
- **Bed offset into a fence or path**: the placement test above.

**Dependencies.** None in code. Its suite runs after ST merges (ST changes the seed house suite and the garden day's
minimum). Shares `services.ts` (one argument) with nobody else in the slate.

**Suite** (`e2e:gardenlook`, port 2729, `GARDEN_DAY_MS` at ST's new minimum):
1. Pixel 7 at default zoom: a planted seed's marker and a sprout each cover ≥ N projected pixels (from
   `snapshot().gardenMeshes` bounds, no pixel reading); calls ≤ +4, programs unchanged.
2. A taps plot 1 on desktop and B on Pixel 7: each ends outside the drawn bed rectangle, within reach; the panel opens.
3. A places a crate over plot 3 by the real UI (inside the old margin, outside the new one where possible, else by
   admin seeding): plot 3 leaves service on both pages within 2 s without a restart; removing it brings it back with
   its plant.
4. The buildable overlay near House 4 shows the recovered cells; a piece inside the new margin is still refused.
5. Zero console errors; no frame carries a profile id.

**Out of scope.** New flower kinds, watering animations, sounds, House 4's interior (SI), plot ownership.

**Needs owner.** No (the margin is a vetter ruling).

---

### ST. Shorter merge checks: a 6-minute seed house suite and an affected-suites gate

**Pitch (for builders, QA and, indirectly, players).** A merge gate takes about 45 minutes instead of three hours:
it runs the suites the change can reach plus a fixed smoke set, two at a time. The full `e2e:all` still runs before
any deploy candidate. `e2e:seedhouse` takes about 6 minutes instead of 18.

**Champion: engineer.** Every merge in cycle 10 paid three hours of `e2e:all` on a 4-core machine shared with
builders; that is why four of five briefs waited for one another. The seed house suite spends most of its 18 minutes
sleeping through one-minute garden days (`scripts/e2e-seedhouse.mjs` l.501-536: up to seven days in check 2 alone).
The `--jobs 2` measurement in README "Testing" (27 min instead of 46 for eleven suites, no new failure) was never
made the default or re-measured on today's 46 suites.

**Objection: community/moderation lead.** "A skipped suite is how a regression reaches players, and the owner
deploys whatever is merged." **Answer adopted:** the gate is for merges only; a deploy candidate still needs a
green full `e2e:all` (the combined QA run), and the suite map fails closed (any changed path it does not know runs
everything).

**How it works (test side, plus one server constant).**
- **Seed house** (`scripts/e2e-seedhouse.mjs`, `server/src/env.ts`): lower `GARDEN_DAY_MS_MIN` from 60,000 to
  20,000 (the production warning when the variable is set stays; production never sets it) and run the suite at a
  20 s garden day; re-derive the suite's `within()` margins from the measured join and walk times under load; run
  check 4 (no garden days needed) while check 2's days pass where the story allows. Target ≤ 7 minutes, checks
  unchanged in meaning.
- **Affected-suites gate** (new `scripts/lib/suiteMap.mjs`, `scripts/e2e-all.mjs` `--affected <base>`): a committed
  table of path globs per suite (for example `client/src/world/Garden.tsx` → seedhouse, phone; `server/src/garden/*`
  → seedhouse; `shared/src/building/*` → build, build2, drag, roomdrag, helpers, helpers2, meadow, seedhouse). The
  runner reads `git diff --name-only <base>`, takes the union plus a fixed smoke set (`acceptance`, `phone`,
  `update`), and runs them with `--jobs 2`. **Any changed path no glob matches runs the full list** (fail closed);
  `shared/src/{collision,levels,jump}.ts`, `shared/src/world/*`, `client/src/player/*`, `client/src/net/*`,
  `server/src/rooms/*` always run the full list. A unit test pins that every suite in `SUITES` appears in the map.
- **`--jobs 2` re-measured** on the current 46 suites, once, with the load average recorded; if no new failure, the
  README recommends it for full passes (the default stays 1 for single-suite runs).
- **Folds PB if QA has not closed the perf question by then** (see PB): the gate's smoke set then includes
  `perf:baseline` default with PB's state report.

**Abuse cases.** None (test side).

**Phone rules.** None.

**Size.** M, about 2.5 builder-days (seed house 1, suite map and `--affected` 1, the `--jobs 2` measurement and
README 0.5). With PB folded in: 3.5.

**Risks.**
- **A wrong map hides a regression.** Fail closed, the always-full list above, and the combined QA's full run before
  any deploy candidate.
- **A 20 s garden day under load**: a watering can slip into the next day; the suite already detects and reports
  that (`(a watering slipped into the next garden day)`), and its acceptance is three green runs at load ≥ 3.
- **Running `--jobs 2` while QA runs** doubles the machine's load; the measurement waits for a quiet slot.

**Dependencies.** None. Touches `scripts/lib/*` and `scripts/e2e-all.mjs` (nobody else in the slate), one constant
in `server/src/env.ts` (garden block; GT does not edit `env.ts`). **Merges first**: every later gate is faster.

**Suite.** None of its own; acceptance: `e2e:seedhouse` three runs in a row, each ≤ 7 minutes, at load ≥ 3;
`node scripts/e2e-all.mjs --affected e9ee50a --list` prints the expected set for three sample diffs (a garden-only
change, a `shared/src/building` change, an unknown path → all); the `--jobs 2` full pass time in README.

**Out of scope.** A faster headless renderer (needs a system package, backlog row), parallel browsers inside one
suite, removing or loosening any check.

**Needs owner.** No; the vetter rules whether merges may use the gate.

---

### SG. Garden pieces for spring: flower bed and window box; planters rest in winter

**Pitch (regular builder).** The Garden palette has two new pieces: a **flower bed** (1 × 2 m, on the ground) and a
**window box** that hangs under a window. Both follow the season with the town's own palette (TQ-0): mulch and
evergreen in deep winter, snowdrops in late winter, crocuses and daffodils in March, tulips in April-May, summer
flowers, asters in autumn. My existing planters stop blooming in the snow: green leaves and berries in winter,
flowers again in spring. My cottage's window boxes look like the town's.

**Champion: regular builder.** First in line since cycle 10 (R5), the catalog rule already ruled (R6), and the
planter rest is a winter fix that matters **now**: every planter on the island blooms in the snow, next to a town
that (with TQ) no longer does. The new pieces are the first building novelty since the holiday pieces stopped being
placeable on 6 January, and they are ready well before March.

**Objection: engineer.** The window box needs a new mount band (under the sill, only on window walls) in
`shared/src/building/validate.ts`, and phase-dependent meshes mean `BuildLayer.tsx` must re-group pieces on a phase
step, which it has never done (it has no phase input today). **Answers adopted:** the window box reuses the existing
`mount` layer and is accepted only on wall styles that have a window (one rule plus a test per wall style); the
re-group happens once per look step for the three affected kinds only, chunked like TW's recolour.

**How it works.**
- **Shared** (`shared/src/building/catalog.ts`, R6): `flower_bed` and `window_box` appended after `'snowman'` in
  `PIECE_KINDS`; `shared/test/seasonalPieces.test.ts` pins the first 62 kinds and asserts the two new ones after
  them. `validate.ts`: the window box is a `mount` piece accepted only on a window wall face, never over a door;
  placeable all year (no seasonal gate).
- **Client** (`client/src/build/seasonalMeshes.ts`, `client/src/build/meshes.ts`, `client/src/build/BuildLayer.tsx`):
  meshes by `bloomStage` (TQ-0); the planter (`meshes.ts` l.331) draws resting heads in `bare` (and `snowdrop`) stages;
  `BuildLayer` reads the phase from `client/src/net/weather.ts` and rebuilds only the `planter`, `flower_bed` and
  `window_box` groups on a stage change. Thumbnails (`client/src/build/thumbnails.ts`) show the summer look.
- **Server:** nothing beyond the catalog (placement rules, caps, rate limits as every piece). **No migration**
  (pieces store the kind's name; the wire sends the appended index).

**Abuse cases.** No text. All existing placement and cap rules; a window box cannot cover a door or a neighbour's
window (existing mount clash rule); helpers place them as any furniture.

**Phone rules.** Each new kind is its own build group: ≤ +4 draw calls in a staged garden scene on every tier; zero
new programs; triangle caps flower bed ≤ 600, window box ≤ 400. Built pieces may appear in the first frame like any
built piece (existing ruling); the season re-group never runs in the first frame.

**Size.** M, about 3 builder-days (catalog and mount rule 1, meshes by stage 1.25, planter rest, re-group and suite 0.75).

**Risks.**
- **Changing existing planters' look** in winter: appearance only, back in spring, README note.
- **Re-group cost** on a large build (2,000 pieces): measured in `perf:baseline` at `--phase deep_winter`.
- **Kind order on the live wire**: append only (R6).

**Dependencies.** TQ-0 (interface commit). Shares no file with TQ beyond importing `bloomLook.ts`.

**Suite** (`e2e:spring-garden`, port 2728): place each new piece by the real UI on desktop and phone; the window
box refused on a plain wall and on a door wall; phase forced `deep_winter` → `spring` changes the meshes with
`programs` unchanged; a planter rests in winter; zero console errors.

**Out of scope.** The bird feeder (needs ambient birds), repaint (RP), new flower kinds in SD's garden.

**Needs owner.** No.

---

### PO. Phone overlays that leave you visible (and no banner over a toast)

**Pitch (new player).** On my phone, the arrival card, the gathering note and other prompts sit where they don't hide
my own character or a name tag. In landscape with Settings open, the arrival card steps aside instead of being cut
off. In Edit character, Cancel / Save no longer covers the last heading. After a reconnect, the fading "Town Square"
banner waits until a prompt toast has gone, instead of drawing over it. On the map, a "Now:" label never sits on a
place name.

**Champion: new player.** The owner plays on a phone; these are the first screens a newcomer sees. Parked twice as
"first filler" and never built.

**Objection: engineer.** Two of the five findings may already be fixed or smaller: gathering labels on the map already
go through `placeLabels` (GA, `MapPanel.tsx` l.184-195), and moving the arrival card changes what `e2e:arrival` and
`scripts/qa-phone-09.mjs` measure. **Answer adopted:** the brief re-shoots all five at 390×844 and 844×390 first and
fixes only what still shows; expected rects are updated in the same brief with the reason.

**How it works (client only, DOM and CSS).**
- Arrival card and hint (`client/src/ui/TodayCard.tsx`, `client/src/ui/today.css`): on touch portrait in the top band
  under the top bar; hidden while any sheet is open.
- Gathering note and other prompts (`client/src/ui/GatheringToast.tsx`, `TakeDownToast.tsx`, `KeepPlaceToast.tsx`,
  `client/src/ui/ui.css`): in landscape anchored to the free side, clear of the character's projected box.
- Place-name banner (`client/src/ui/Hud.tsx` `LocationCard` l.537): waits while `usePromptSlot` has any prompt
  wanting the slot (`client/src/ui/promptSlot.ts`), or sits in its own band that no toast uses.
- Edit character (`client/src/ui/CustomizationScreen.tsx` l.281): the sticky action bar reserves its height in the
  scroll area.
- Map labels (`client/src/ui/panels/MapPanel.tsx`): only if the re-shoot still shows an overlap.

**Abuse cases.** None.

**Phone rules.** DOM only; `elementFromPoint` at 390×844 and 844×390 against the character's projected box, the
joystick, action, jump and camera buttons, toasts, top bar and bottom nav.

**Size.** S, about 1.5 builder-days.

**Risks.** Changed expected rects in `e2e:arrival` / `qa-phone-09.mjs` (updated in the brief, reasons stated).

**Dependencies.** None. Touches no file of TQ, GT, SG or ST.

**Suite** (`e2e:overlays`, port 2733): each prompt due in turn: the character's projected centre uncovered at both
sizes; Settings open in landscape hides the card; the banner and a prompt toast never overlap after a forced
reconnect; Edit character's last heading visible above the bar; zero console errors.

**Needs owner.** No.

---

### PB. A perf baseline that explains itself (the two phone states)

**Pitch (for QA and builders).** When `perf:baseline --tier phone` comes up at ~370 calls instead of 548, the result
file says why: which groups were drawn, whether the shadow pass ran, which graphics tier and render profile the page
actually used, whether the garden, keepers or lamps were in frame, and the diff by group against the reference. A run
in the wrong state fails with that diff instead of passing or failing silently.

**Champion: engineer.** The baseline is the phone rule's only teeth (cycle 10 R16). A baseline that comes up in two
states cannot tell a regression from a lucky run: either state can hide a real +4 calls. QA is investigating; this
committee treats the cause as unknown.

**Objection: world/art director.** "A day of tooling with nothing for players, while QA may close it anyway."
**Answer adopted:** PB is conditional: if the cycle 10 QA report names and fixes the cause, PB shrinks to recording
the state fields (half a day) and folds into ST; otherwise it is ST's extra day.

**How it works (scripts and debug only).**
- `scripts/perf-baseline.mjs`: per view, record `snapshot().gfx` (tier, profile, pixel ratio, shadows on/off), the
  renderer's per-pass call counts (`buildRender.passes` already exists for the build layer; extend to the whole
  frame by object name prefix), `gardenMeshes`, the keepers in view and the stored tier in `localStorage`
  (`elsewhere.gfxTier.v1`), and the commit; a run whose state fields differ from the reference fails with a
  "different state" message and the per-group diff.
- Debug section only (`client/src/net/debug.ts` registration style) for any field the snapshot does not expose; no
  player-visible change.

**Abuse cases.** None.

**Size.** S, about 1 builder-day (0.5 if QA closed the cause).

**Risks.** Recording more per frame must not change the counts it records (the hooks count, they do not draw).

**Dependencies.** Waits for the cycle 10 QA report.

**Suite.** None; acceptance is three phone-tier runs whose state fields are identical, or a run that fails with the
"different state" diff.

**Needs owner.** No.

---

### AL. The island almanac (winter first: snow days and snowmen)

**Pitch (community lead).** At the Town Hall archive, an **Almanac** page shows the last fortnight: each day's
weather in small icons, hours of snow (and from March, rain), the first snow of the winter, the deepest cover, and
how many snowmen residents built (a count, no names). The Gazette gets an occasional line: "It snowed for 14 hours
this week, mostly on Thursday night."

**Champion: community/moderation lead.** Weather is a pure function of time, so the past is recomputed, not stored;
it gives the Gazette honest, count-only news in a quiet winter, when few people are online at once. Winter has its own
material (snow, cover, snowmen) so AL need not wait for spring rain.

**Objection: new player.** "A page of past weather is not something I came for; it is a second Gazette tab." And the
engineer adds: **its record is only honest from the day MQ's override log is live**, and MQ is not deployed; until
then any forced snow for a screenshot on the live world is invisible to it. **Answer:** AL ranks 7 and waits for
cycle 12, after cycles 09-10 are deployed, starting its record at the log's first entry (days before it are not
shown).

**How it works.** As in the cycle 09/10 proposals: `server/src/weather/almanac.ts` (new) recomputes days from
`weatherAt`, `snowCoverAt` and `wetnessAt` (`shared/src/weather.ts`), subtracting override windows read from
`server/src/weather/overrideLog.ts`; a `snowman_built` world event (significance 0, no actors) appended in
`shared/src/memory.ts` and written from `server/src/building/index.ts` on a snowman placement; `GET /api/almanac`
(session, the `rest` limit); templates `first_snow`, `weather_week` in `server/src/gazette/templates.ts`; an Almanac
tab in `client/src/ui/panels/GazettePanel.tsx`. **No migration.**

**Abuse cases.** Read-only; the `rest` limit; aggregates only; overridden hours left out and the day marked "the
island's keeper set the weather".

**Phone rules.** A panel; 390 px layout check.

**Size.** M, about 2 builder-days.

**Risks.** The record starts late (above); the override log is capped at 500 entries (MQ), so a busy test world can
age out old windows: the almanac covers 14 days only.

**Dependencies.** MQ deployed (its log). Gazette files (`templates.ts`, `index.ts`) were touched by MM and SD: merge
after both, which are merged.

**Suite** (`e2e:almanac`, port 2734): the page lists the server's computed days; a forced snow is marked as set; the
first-snow line only for a real first snow in range; 390 px layout; zero console errors.

**Needs owner.** No.

---

### SI. The Seed House opens: House 4's interior (SD stage 2)

**Pitch (world/art director).** House 4's door opens. Inside, the Seed House: shelves of seed packets, a potting
bench, watering cans on hooks, a chalk board with the season's flower ("This month: snowdrops"). The seed box moves
indoors (or gains a twin), so in rain I can take my packet under a roof; the plots stay outside.

**Champion: world/art director**, seconded by the regular builder: the Post House showed that a public interior gives
a feature a home, and House 4 has been "the Seed House" in name since cycle 03.

**Objection: engineer and community/moderation lead.** The engineer: opening House 4 widens its door collider
(`shared/src/world/buildings.ts`: closed cottage door 1.05 m, `postHouse()` 1.8 m) and changes `COLLIDERS`; the
cycle 07 re-record procedure (`scripts/rerecord-movement-fixtures.mjs`) only vouches for collider **additions**, so
both level-0 movement fixtures need an explicit owner or orchestrator ruling; the Post House pattern's terrain pad
(`pad.front`) re-levels ground in front of the door, where the garden's plots stand. The community lead: **stage 1 has
had no real use at all** (not deployed); the backlog's own condition for stage 2 is "after stage 1 has real use".

**How it works (outline).** `postHouse()`-style `seedHouse()` in `shared/src/world/buildings.ts`; an `InteriorSpec` in
`shared/src/world/interiors.ts` (`SPECS` l.525); furniture in `client/src/world/arch/walkin.ts`; a `station_seed_shelf`
indoor station (existing interior-anchored stations, so `server/src/garden/index.ts` routes it like the box); the
fixtures re-recorded under a ruling extending the MF rule to "a door widened: every direct change within 1.5 m of the
removed collider span"; `gardenStations.test.ts` re-pinned for the pad.

**Abuse cases.** As the Post House (no new text, no new message beyond the station's existing garden calls).

**Size.** M-L, about 4.5 builder-days.

**Risks.** Movement fixtures (above); the pad moving plot heights; `worldDataHash` changes (expected).

**Dependencies.** SD stage 1 deployed and used; owner question 1.

**Suite** (`e2e:seedhouse2`, port 2735): walk in by click and by keys on both clients; take a packet indoors; the
plots unchanged; the fixtures' tests pass on the re-recorded files; zero console errors.

**Needs owner.** Yes (question 1).

---

## Ranking and the argument

The committee ranked by three questions in order: **does it fix something players see this winter**, **does it make
already-built work land** (most of cycles 09-10 is about to meet its first players at once), and **does it make every
later cycle cheaper**. New content came after those.

1. **TQ (unanimous first).** The spawn view shows summer flowers in snow for the next ten weeks, now next to SL's cold
   land; client-only colour values on TW's machinery; no new draw call. It also hands SG its palette.
2. **GT (4-1).** SD is about to meet its first real players; four known defects, each of which can make the together
   loop fail silently on a phone. *Dissent (world/art director):* "polish before use; deploy first and see". Answered
   by the new player: the defects were seen by the builder on the target device class; real use would only confirm them.
3. **ST (3-2).** Three hours per merge gate is what serialised cycle 10. *Dissent (new player and community lead):*
   "players never see suite time", and the community lead's objection above. Both accepted the fail-closed map and the
   full pass before any deploy candidate as the condition of their vote.
4. **SG (4-1).** First in line by R5, catalog rule ready (R6), and the planter rest is a winter fix. *Dissent
   (engineer):* would rather build it after TQ merges than on TQ-0 in parallel; the committee keeps the parallel plan
   because TQ-0 is a pure function shipped in TQ's first half day.
5. **PO (unanimous fifth).** Cheap, phone-first, twice parked as filler.
6. **PB.** Valuable only if QA has not closed the two-state question; therefore folded into ST conditionally, not a
   brief of its own.
7. **AL.** *Dissent (community/moderation lead):* wanted AL above PO, for honest winter news in the Gazette. The
   majority: its record is only honest once MQ's override log is live, which needs a deploy; cycle 12.
8. **SI.** *Dissent (world/art director and regular builder):* wanted the fixture question asked now so SI can be the
   spring headline in cycle 13-14. The committee agrees to ask (owner question 1) but not to build before stage 1 is
   deployed and used.

## Recommended slate (five briefs, about 12.5 builder-days)

| Merge order | Code | Size | Can start | Browser-heavy | Why in |
|---|---|---|---|---|---|
| 1 | **ST** (+ PB if QA has not closed it) | M (2.5; 3.5 with PB) | now | yes (seed house runs, one `--jobs 2` pass in a quiet slot) | Every later gate is faster; merges first. |
| 2 | **PO** | S (1.5) | now | light (one suite) | Touches nothing else; can merge as soon as green. |
| 3 | **TQ** | M (2.5) | now; **TQ-0 in its first half day** | yes, from wave 2 (screenshots by phase) | The winter spawn view; gives SG its palette. |
| 4 | **GT** | M (2) | now (code); suite after ST merges | yes, wave 2 | SD's first players must be able to see and reach their plants. |
| 5 | **SG** | M (3) | on TQ-0 (about day 0.5) | yes, wave 2 | Building for winter and spring; planters rest in the snow. |

**Total ≈ 11.5 builder-days, ≈ 12.5 with PB folded into ST.** If capacity is short, drop PO first (it stays first
filler) and the slate is ≈ 11. If capacity frees up, AL is next only after cycles 09-10 are deployed.

**Waves (4 CPUs, at most 2-3 browser-heavy workers at once).**

| Wave | Starts | Workers | Browser-heavy at once |
|---|---|---|---|
| 1 | day 0 | **ST** (seed house runs), **PO** (its suite at the end), **TQ** (TQ-0, tags, tables, unit tests), **GT** (server and client code, unit tests), **SG** from day 0.5 on TQ-0 (catalog, rule, meshes, unit tests) | 2 (ST, PO) |
| 2 | when ST merges (about day 2-3) | **TQ** (suite, screenshots), **GT** (suite at ST's garden day), **SG** (suite) | at most 3, staggered so no more than three Chromium-driving processes run at once |
| QA | after SG merges | combined QA: full `e2e:all` (the gate does not replace it) | 1 |

**Interface commit:** TQ-0 (`client/src/world/bloomLook.ts`: `bloomStage`, `bloomPalette`, `TOWN_BLOOMS`). **No
migration** anywhere. **No new server service, no new client message.**

**Rulings needed from the vetter.**
- TQ may edit `client/src/world/{geom,Architecture,seasonLook,snowCover,Terrain}.ts(x)` and the bloom tags in
  `client/src/world/arch/{kit,decor}.ts` (no geometry, order or randomness change; tests prove it).
- GT may add a garden-only build margin in `shared/src/building/protected.ts` (and an optional `buildMargin` on
  `StationDef` in `shared/src/activities.ts`), with the proofs above; `NATURE_MARGINS` untouched.
- SG may append two kinds to `shared/src/building/catalog.ts` and the window-sill rule in `validate.ts` (R6).
- ST may lower `GARDEN_DAY_MS_MIN` in `server/src/env.ts` to 20,000, and merges may use `e2e:all --affected` (full
  pass before any deploy candidate).

**Shared files in the slate, and who goes second.**

| File | Briefs | Rule |
|---|---|---|
| `client/src/world/seasonLook.ts` | TQ | `MASK` members appended. |
| new `client/src/world/bloomLook.ts` | TQ (TQ-0), SG imports | TQ-0 first. |
| `shared/src/building/catalog.ts`, `validate.ts`, `shared/test/seasonalPieces.test.ts` | SG | R6. |
| `shared/src/building/protected.ts`, `shared/test/margins.test.ts`, `shared/test/gardenStations.test.ts` | GT | ruling. |
| `shared/src/activities.ts` | GT (optional `buildMargin`) | append-only. |
| `server/src/garden/index.ts`, `server/src/services.ts` | GT | one argument in `services.ts`. |
| `server/src/env.ts` | ST | the garden minimum only. |
| `client/src/world/Garden.tsx` | GT | — |
| `client/src/build/{meshes,seasonalMeshes,BuildLayer,thumbnails}.ts(x)` | SG | — |
| `client/src/ui/*` (TodayCard, toasts, Hud `LocationCard`, CustomizationScreen, MapPanel) | PO | — |
| `scripts/lib/*`, `scripts/e2e-all.mjs`, `scripts/e2e-seedhouse.mjs`, `scripts/perf-baseline.mjs` | ST (+PB) | ST first; others add one `SUITES` line each after it, in port order, `ifExists: true`. |
| `package.json` | all with suites | one line each (2727 TQ, 2728 SG, 2729 GT, 2733 PO). |
| README, `docs/ARCHITECTURE.md` | all | own sections. |

**Never touched by the slate:** `server/src/rooms/*`, `server/src/persistence/*`, `shared/src/{collision,levels,jump}.ts`,
`shared/src/world/*`, every movement fixture, `client/src/player/*`, `server/src/moderation/*`, `server/src/activities/*`,
`fly.toml`, `Dockerfile`.

**Deploying.** Unchanged: each merged brief is a deploy candidate only after the combined QA's full run; `fly deploy`
is the owner's. Because cycles 09 and 10 are not deployed, the committee recommends the owner deploy **the cycle 10
tree as soon as its combined QA is green** (before 20 December, so TD's take-down note is live before 7 January), and
cycle 11 separately after its own QA (owner question 4).

## Parked ideas (with reasons)

- **AL** The almanac: cycle 12, after cycles 09-10 are deployed (its record is only honest from MQ's override log
  going live). Winter material is enough; it no longer needs to wait for spring rain.
- **SI** House 4's interior: after stage 1 is deployed and has a few weeks of use, and after owner question 1.
- **PB** as a brief of its own: only if the cycle 10 QA leaves the two-state question open and ST cannot take it.
- **Join retries that honour `Retry-After`** (new, from reading `client/src/net/connection.ts`; see "Risks"): 0.5
  day, first filler for any brief that frees up; it matters on the first deploy with a school or carrier NAT.
- **HI** Hello, newcomer and **KS** Keepsakes: still held; nothing they wait for (MO and GA in real use) can happen
  before a deploy.
- **RP** Repaint a placed piece: held again because SG edits the building code this cycle.
- **SH** Shop hours: unblocked by R1 but nobody asked; re-propose with a player or owner request.
- **SF** Snowball fights: parked to November 2027 (cycle 09 R3).
- **Adaptive quality** and **the rain-on-phones rule**: still need live phone readings (R4), which need a deploy.
- **Faster headless renderer** (backlog, cycle 03): needs `libegl` packages in the environment (the environment's
  owner), not a builder.
- **Considered and rejected this cycle:** new flower instances for the town (triangles on phones; TQ recolours),
  a nightly "snow on the cart" mesh swap (geometry by season), owned garden plots (squatting), keepers who water
  (simulated activity), lowering `matchmakeBurst` or removing it (the cycle 10 reasons stand), running browser suites
  in parallel inside one suite (shared server state in the stories), deleting slow checks to save time.

## Questions for the owner

Each has the committee's recommended default, written so a vetter can adopt it as a reversible ruling.

1. **House 4's interior and the movement fixtures (SI).** Opening House 4 widens a door collider, which changes both
   level-0 movement fixtures that the stairs work treats as never re-recorded; the existing re-record tool vouches
   only for added colliders. *Recommended: not this cycle. When SI comes (after stage 1 has a few weeks of live use),
   allow a re-record under the cycle 07 MF rule extended to "a widened door: every direct change within 1.5 m of the
   removed collider span", with the printed diff in the merge notes. Reversible: until SI is built nothing changes.*
2. **What the town's flowers show in winter (taste, TQ).** *Recommended: deep winter = evergreen sprigs with a few red
   berries and bare mulched beds; late winter = snowdrops; March = crocus and daffodil; April-May = tulips; summer as
   today; autumn = asters. One constant (`TOWN_BLOOMS = 'summer'`) restores today's look; glance at the square on your
   Pixel after deploy.*
3. **Shared addresses (schools, phone networks).** Since cycle 10, more than 10 joins in a moment from one address
   wait (one every 2 s after that). *Recommended: keep 10 until a real report; add the 0.5-day client fix that honours
   `Retry-After` (parked filler) before any deploy you expect a class or a group to join at once. Raising the burst to
   20 is a one-line config change if you hear of a group waiting.*
4. **Deploy order.** *Recommended: deploy the cycle 10 tree as soon as its combined QA is green, before 20 December
   (TD before 7 January; SL, SD and MM then have weeks of real use before their dates), and cycle 11 separately after
   its QA. Reversible: deploys are your call at any time.*
5. **The mid-February summary (cycle 10 R4) stands**, with one addition: how many garden plots had a bloom. Counts
   only, no ids or names. *Recommended: unchanged date (16 February); if nothing is deployed by then, skip it.*

**Separately: things that cost money, need a deploy, secrets or a real device.**
- **Deploy** (`fly deploy`, a few seconds' disconnect): cycles 09 and 10 (question 4), then cycle 11.
- **A real device:** a noon glance on your Pixel at the cool winter (SL, R3), the town's winter beds (TQ) and the
  garden at default zoom (GT); one shared-address check after deploy (two phones on one Wi-Fi, one on mobile data,
  all joining at once) for the seat-burst guard behind the real Fly proxy.
- **Money:** none in the slate. `fly scale memory 2048` stays under R2 (only if MM's weekly peak passes 800 MB or a
  backup is refused for memory, after MM has been live a week).
- **Secrets:** none. `GARDEN_ENABLED=0` stays the garden's off switch (`fly secrets set`), unchanged.
- **Environment (not money):** `libegl` / Mesa EGL packages for a faster headless renderer, if the environment's owner
  wants the old backlog row.

## Risks found by reading the code (all "not tried")

1. **Join retries drain the per-minute bucket behind a shared address.** `server/src/http/addressLimits.ts`
   `takeMatchmake` (l.52-56) takes both `matchmake` and `matchmakeBurst` on every POST, and `RateLimiter.take`
   (`server/src/moderation/rateLimit.ts` l.12-26) spends a bucket only when it grants, so a POST refused by the burst
   bucket still spends a per-minute token. The client treats 429 as transient and retries on its own backoff
   (`client/src/net/connection.ts` `isTransient` l.66, `REJOIN_BACKOFF` l.72: 0.4, 1, 2, 4, 8, 12 s), ignoring
   `Retry-After`. Thirty phones behind one school NAT after a deploy would send far more than 60 POSTs in the first
   minute; once the per-minute bucket is empty, both refuse, and the last arrivals could wait well over a minute. Not
   tried.
2. **A covered plot is only noticed at boot.** `server/src/garden/index.ts` l.398-415 runs `covered()` once in
   `load()`; `services.ts` (l.112) does not give the garden the building service, although `building.onChange`
   exists (`server/src/building/index.ts` l.204) and homes uses it. Matches the builder's observation. GT fixes it.
3. **Why a piece can cover a plot at all.** `buildableAtWith` (`shared/src/building/protected.ts` l.157) is a point
   predicate (2.2 m circles around each station), while the garden's clearance is 1.0 m from a piece's footprint
   (`PIECE_CLEARANCE`, `garden/index.ts` l.69). If placement checks sample points of the footprint, a long piece can
   pass between samples. Not tried; GT's suite check 3 will show whether it happens through the real UI.
4. **Town flower tags and randomness.** Every `B.random()` in a town chunk shapes everything built after it
   (`client/src/world/arch/buildings.ts` l.479's dummy `flowerBox(B, 0.01)` exists to keep streams stable). Any TQ
   change that adds or removes a `random()` call reshuffles every cottage in that chunk. TQ's positions-hash test is the
   guard.
5. **Upload size of a town recolour on a phone.** The town chunks' colour buffers are much larger than Nature's
   templates; a whole-buffer upload per look step could stall a phone frame. Not measured; TQ measures and falls back
   to partial updates.
6. **The perf baseline's two states: hypotheses only.** A ~180-call gap is about the size of a shadow pass's share in
   the default view; the tier is read from `localStorage` (`elsewhere.gfxTier.v1`), which persists across pages of one
   browser profile; the garden and keepers enter and leave frames on server time. None of these is established; QA is
   investigating, and PB makes the result file say which state it measured.
7. **The seed house suite's floor is the garden day's minimum.** `GARDEN_DAY_MS_MIN = 60_000`
   (`server/src/env.ts` l.176) and check 2's loop of up to seven garden days (`scripts/e2e-seedhouse.mjs` l.501) put
   at least about eight minutes of sleeping into every run. ST lowers it.
8. **House 4's pad and the garden.** The Post House pattern re-levels terrain in front of the door
   (`postHouse()` `pad.front`, `shared/src/world/buildings.ts` l.97); the garden's beds read `groundHeight` at build
   time (`client/src/world/Garden.tsx`), within 9 m of House 4's door. SI would move the beds' heights and the
   `gardenStations.test.ts` pins.
9. **The almanac's honesty depends on a log that is not live.** `server/src/weather/overrideLog.ts` writes only
   after MQ is deployed; any forced weather on the live world before that is unrecorded and would read as weather.
10. **The map's "Now:" overlap may be gone.** `client/src/ui/panels/MapPanel.tsx` l.184-195 already places gathering
    labels with the pin labels (GA); cycle 08 QA's finding predates or ignores it. PO re-shoots before changing.
11. **The bed you stand on.** `walkToInteract` (`client/src/player/navigation.ts` l.627-637) aims at the station
    position, which is the bed's centre (`Garden.tsx` draws beds at the station spot, l.73-74); a tap-walk stops about
    0.75 m out (radius 1.1 − 0.35), at the rim, but a keyboard walker or a tap on the soil ends on the bed. GT moves
    the drawn bed, not the station.
