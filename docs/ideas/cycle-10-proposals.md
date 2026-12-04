# Cycle 10 — Ideas committee proposals

Date: 2026-12-04. Read-only pass on the integration tree (`c161de4`, "Merge branch 'cycle8-qa'"), which holds
all of cycle 08 (QL, FT, JB, RS, MO, PR, GA, AR and their follow-ups) and all of cycle 09 (VR, TD, DW, TW, RA).
Nothing was built, tested or launched; a QA worker was running browser suites on this machine, so the committee
kept to reading. **The cycle 09 combined QA is still running and its findings are not available to this
committee.** What this file says about cycle 09 comes from the code, the README and the cycle 09 builders'
observations passed on by the orchestrator. If cycle 09 QA finds something that changes a candidate below, the
vetter must re-check that candidate.

Sources:
- `docs/ideas/README.md` (product rules), `docs/ideas/backlog.md` (every proposed / deferred / parked / held row),
  `docs/ideas/cycle-09-proposals.md` (format), `docs/ideas/cycle-09-decisions.md` (sections 1-4, 8, 9, 10; the
  binding rules in section 3 hold for every candidate below), `docs/ideas/cycle-08-proposals.md` (SD, SH, RP, CU);
- `README.md` "Not verified / known limitations" (cycle 08 QA notes, cycle 09 RA, VR, DW), `docs/DEPLOY.md`
  ("Disk and backups", "If the machine runs out of memory"), `fly.toml` (one machine, `memory = "1gb"`),
  `Dockerfile` (`CMD ["node", "server/dist/index.js"]`, no heap flag);
- code read to size the work:
  - shared: `config.ts` (`rateLimits.report` l.81, `matchmake` l.91, `mod` l.119; `moderation.abuseStrikes` /
    `abuseWindowMs` / `autoMuteMs` l.195-197; `network.maxClientsPerRoom` l.42), `weather.ts` (`seasonPhaseAt`
    l.226, phase boundaries l.219-233), `building/catalog.ts` (`PIECE_KINDS` appends l.74-83, `planter` l.359,
    the five winter kinds l.441-446), `world/buildings.ts` (`cottage`, `postHouse`), `world/interiors.ts` (`SPECS`);
  - server: `moderation/index.ts` (`noteRateLimited` l.223-238), `moderation/moderators.ts` (the `mod` bucket and
    its strike l.349-351), `gatherings/index.ts` (`report` keyed by session l.425-427), `http/addressLimits.ts`
    (the matchmake guard l.49-71), `rooms/WorldRoom.ts` (read only: `maxClients` l.187, `on()` strikes l.450-460,
    `onCreate` l.209-244), `housekeeping/index.ts` (`memoryCeilingBytes: 850 MB` l.49, the backup memory guard
    l.457-464), `http/admin.ts` (`GET /api/admin/disk`), `http/api.ts` (`worldDataHash` l.97-103),
    `persistence/index.ts` (`range()` `LIMIT 5000` l.397-398), `gazette/index.ts` (l.184, l.200-212),
    `persistence/db.ts` (PGlite create, l.36-42);
  - client: `world/seasonLook.ts` (`STRAW` l.47, `strawAmount` l.50, `templateLook` spring l.155, `flowerShare`
    l.179), `world/env.ts` (`applyWeather` rain block l.372-381), `world/Snowfall.tsx` (`RAIN_DAY` l.146, rain
    opacity × 0.6 l.148), `world/snowCover.ts` (`GroundLook` l.72, `SnowCoverPainter` l.168), `world/Nature.tsx`
    (wildflowers only outside the woods l.443), `world/Lighting.tsx` (shadow setup l.99-126), `build/meshes.ts`
    (`planter` l.331), `ui/TodayCard.tsx`, `ui/today.css`, `ui/CustomizationScreen.tsx`, `ui/panels/MapPanel.tsx`
    ("Now:" labels l.194, l.362);
  - tests and scripts: `vitest.config.ts` (no `testTimeout`, so vitest's 5 s default), `shared/test/` (47 files;
    `seasonalPieces.test.ts` kind-order pin l.74), `shared/test/fixtures/moves-level0.json`, `scripts/e2e-ui.mjs`
    (`goInteract` l.96), `scripts/lib/browser.mjs` (`hopToward` l.81, its give-up message l.205), every
    `scripts/e2e-*.mjs` port default;
  - Colyseus `@colyseus/core` 0.18.30 (read from the cycle 8 QA worktree's `node_modules`, read only):
    `DEFAULT_SEAT_RESERVATION_TIME = COLYSEUS_SEAT_RESERVATION_TIME || 15` seconds.

Format as in cycles 06-09: sizes are for one builder, **S ≤ 1.5 builder-days, M 2-4, L 5+**. Each candidate gets
at most one browser suite of ≤ 5 checks (desktop + Pixel 7 touch, `launchBrowser`), on the next free ports
(**2722, 2723, 2725, 2726, 2727**: 2700-2721 are taken, 2713 is `WEATHER_PORT + 10`, 2724 is the resync proxy).
Every candidate keeps the binding rules of cycle 09 section 3: server authority, validated and moderated player
text, authentication and rate limits on anything new, no secrets in the client, no simulated players or activity,
no paid or external service, one machine and one process, desktop and phone, and on the `phone` and `safe` tiers
no new shader program, no real-time light and nothing new in the first frame.

## Where we are

**Live and working, as far as we can see.** The winter release is live and the owner reports it working on a
Pixel 10 Pro XL. Cycle 08 (moderation from inside the game, gatherings, phone readings, the arrival card, the jump
button) and cycle 09 (the reload pill, taking down holiday pieces, disk watch and backups, the land following the
seasons, spring rain) are merged on the integration branch. **Whether cycle 09 has been deployed, we cannot see**
(`fly deploy` is the owner's step; TD was asked for before 7 January).

**What changes in the calendar.** Cycle 10 would ship in January-February. The Town Square decorations go away on
their own on 7 January; players' holiday pieces stay until their owners take them down (TD). The land is in
`deep_winter` until 15 February, `late_winter` until 1 March, then `early_spring` (March), `spring` (April-May).
Rain starts falling with spring on 1 March (RA, showers in 30 % of spring fronts). So cycle 10 ships into the last
weeks of winter and must be ready for March and April.

**What the cycle 09 builders saw (from their screenshots and test runs; cycle 09 QA has not reported yet).**
- **Deep winter without snow reads as a warm hay meadow, not winter.** The ground's winter tint is a warm
  multiplier (`seasonLook.ts` l.47: `STRAW = { r: 1.12, g: 0.98, b: 0.66 }`, amount 0.45), canopies are tinted
  towards a warm brown (`DULL = [0.72, 0.62, 0.5]`), and the day's light is the same as in summer (`env.ts` time-of-day
  keys have no season).
- **Late-winter snowdrops are too small to read.** They are the summer wildflower meshes recoloured white, drawn
  at 25 % (`flowerShare('late_winter')`, l.179), only outside the woods (`Nature.tsx` l.443).
- **Spring looks like summer wherever no fruit tree is in frame.** In `spring` only the fruit trees blossom; every
  other canopy and the ground are their summer colours (`templateLook` l.155-162, `strawAmount` 0 in spring).
- **Daytime rain is a faint drizzle with strong sun shadows**, convincing only at dusk, faint on phones. In rain
  the sun keeps about 60 % of its strength (haze × 0.85, rain × 0.7: `env.ts` l.379) while the sky light drops
  12 %, so shadows stay hard; the streaks are a pale grey-blue (`RAIN_DAY` = 0.70/0.76/0.86, l.146) at 60 % of
  snow's opacity against a pale daytime ground.
- **The server sat at 470-680 MB with an empty world** in local tests, against a 1 GB machine and an 850 MB backup
  memory guard (`housekeeping/index.ts` l.49). Never measured on the live machine. If the live server sits there
  too, the backup guard (`rss + 2 × directory > 850 MB`, l.457) refuses any backup once the database directory
  passes roughly 85-190 MB.
- **The Gazette reads at most 5,000 events per issue** (`persistence/index.ts` l.398, oldest first), so a busy
  week silently loses its latest events.
- **Several shared geometry unit tests hit vitest's 5 s timeout whenever the machine is loaded** (no
  `testTimeout` in `vitest.config.ts`), and e2e click-to-move end positions vary by centimetres between runs.

**Cycle 08 QA findings still open (backlog, status proposed).** Moderators can be auto-muted by the general abuse
rule; gathering reports reset with a reconnect; each matchmake request reserves a seat before any session check;
phone overlays cover the own character (arrival card, gathering note) and the Edit character bar and the map's
"Now:" labels overlap text; `e2e-ui`'s walk helper and the hop helper do not know the roof rule. All five are
folded into candidates below (MQ, PO, TS). **The cycle 09 QA worker may fix the moderator auto-mute; MQ says
"skip if QA fixed it".**

**Unverified, and still so.**
- Real phones beyond the owner's own Pixel impressions; WebKit / iPhone never.
- Phone readings (PR), live disk and memory numbers, moderator actions, gathering attendance: all behind the
  admin token. **This committee cannot see any of them.** There is still **no evidence visible from here that
  MO or GA have had real use**, which is the condition the held HI and KS were waiting for.
- Real Postgres / Supabase: never run.

**What we do not have.** No player feedback beyond the owner's, no retention data. Nothing below claims otherwise.

## Candidates

| Rank | Code | Name | Type | Size (builder-days) | Needs owner |
|---|---|---|---|---|---|
| 1 | **SL** | Seasons you can read: a cold winter, a green spring, rain you can see | update | S-M (2) | **taste: the winter look** |
| 2 | **MQ** | Moderators, reports and seats: three QA fixes | maintenance | S (1.5) | no |
| 3 | **MM** | Know the server's memory, and a Gazette that reads the whole week | performance / maintenance | M (2.5) | **yes: 2 GB only if measured** |
| 4 | **SD** | The Seed House garden (stage 1: shared plots, no house interior yet) | new feature | M (4) | no |
| 5 | **SG** | Garden pieces for spring: flower bed and window box; planters rest in winter | new feature (building) | M (3) | no |
| 6 | **PO** | Phone overlays that leave you visible | update | S (1.5) | no |
| 7 | **TS** | Steadier tests: geometry timeouts, roof-aware walk helpers, walk tolerances | maintenance | S (1-1.5) | no |
| 8 | **AL** | The island almanac (with the weather override log) | new feature | S-M (2) | no |

Mix: three new features (SD, SG, AL), two updates (SL, PO), three maintenance / performance (MQ, MM, TS).

Held and not re-proposed (see "Hold for later"): **HI** newcomer leaf, **KS** keepsakes, **RP** repaint, **SH** shop
hours, **SF** snowball fights. **CU** currency is owner question 1.

---

### SL. Seasons you can read: a cold winter, a green spring, rain you can see

**Pitch.** It's late January and it hasn't snowed for a week. The island looks cold: the grass is a pale,
frosted grey-olive, the oaks and birches are bare-looking grey-brown, the pines stand out dark green, and the
daylight is lower and cooler, a little blue in the shadows. In late February, clumps of snowdrops under the trees
and along the paths are big enough to notice. In April the island is a fresh, bright yellow-green, quite unlike
the deep green of July. And when it rains at noon, it looks like rain: the sun goes behind the clouds, the shadows
soften almost to nothing, and the streaks are visible against the ground, on the phone too.

**Why now.** The seasons are on screen every day for everyone, and the builder's own screenshots say the winter
reads as late summer hay and the spring as summer. The calendar presses: `late_winter` starts 15 February,
`early_spring` and rain on 1 March. This is the cheapest way to make cycle 09's work land as intended, and it is
pure tuning of existing CPU paths: no new program, instance, triangle or draw call.

**How it works (all client, all CPU, all in files TW and RA already own).**
- **Winter ground and canopies** (`client/src/world/seasonLook.ts`): replace the warm `STRAW` multiplier with a
  cool, desaturated "frost grass" look. The painter only multiplies (`snowCover.ts` `GroundLook.tint`), so the cool
  look is a multiplier that lowers red and green more than blue (proposed `{ r: 0.86, g: 0.9, b: 0.92 }` at 0.5,
  tuned by screenshots), and `DULL` becomes a cooler grey-brown. Grass tufts follow the ground as today.
- **Winter light** (`client/src/world/env.ts`): a small seasonal adjustment applied after the time-of-day palette
  and before `applyWeather`: in `deep_winter` / `late_winter`, a cooler, slightly weaker sun and a bluer sky light
  (`hemiSky`), fading out across `early_spring`. Pure function of `(phase, progress)`, unit tested; `summer` is the
  identity.
- **Snowdrops you can see** (`seasonLook.ts`, `Nature.tsx`): in `late_winter` the flower templates are drawn at a
  larger share (0.25 → 0.5) and the snowdrop look scales the petal vertices of the flower templates up (a
  position-attribute rewrite of the existing templates on a look step, the same "one upload per template per step"
  rule as the recolour; restored exactly at `summer`). No new instances (R9 of cycle 09 stands).
- **A green spring** (`seasonLook.ts`): in `early_spring` and the first half of `spring`, oak and birch canopies and
  the ground get the `FRESH` yellow-green multiplier (today only `early_spring` canopies get it, at ≤ 0.4), fading
  to the baked summer colours by the end of May.
- **Rain you can see by day** (`env.ts` rain block, `Snowfall.tsx` uniforms only):
  - the sun drops much further in rain (proposed `× (1 − 0.65 r)` instead of `× (1 − 0.3 r)`), the sky light rises
    a little instead of falling, so shadows soften;
  - on tiers with shadows, the directional light's `shadow.intensity` (three 0.187) eases down in rain; it is a
    uniform value, and the brief must prove `info().programs` is unchanged;
  - the day streak colour becomes darker and bluer (`RAIN_DAY`) with a higher opacity factor, and the streak point
    size on the `phone` tier gets its own value. **Uniform values only: the snowfall program's source does not
    change, so nothing recompiles on any phone.**
- Server, shared, protocol: nothing.

**Abuse and honesty.** No player input; the season and the weather stay the server's.

**Phone rules.** Zero new programs, draw calls, instances or triangles. The petal scale is a CPU upload on a look
step, as the recolour already is (TW's chunked recolour). Nothing in the first frame (the look is applied after the
first weather payload). `safe` gets the colours and the light, as today.

**Size.** S-M, about 2 builder-days (tables and light 0.5, snowdrop scale 0.5, rain 0.5, before/after screenshots
at every phase, day and dusk, desktop and phone, 0.5).

**Risks.**
- **Taste.** "Cold" can read as "dead". The review set must show a no-snow January noon, a February snowdrop clump,
  an April meadow and a noon shower, desktop and phone, next to the cycle 09 shots. Owner question 4 asks for a
  veto on the cold look; reverting is a table change.
- **The perf reference and every existing suite** are pinned to `summer` (cycle 09 R8), where everything stays
  the identity; a unit test asserts it.
- **`shadow.intensity`** must be checked against the installed three to be a plain uniform; if it is not, drop
  that line and rely on the sun/sky balance.

**Dependencies.** None. Must not touch the server weather (RA's) or the movement path.

**Suite** (`e2e:seasonlook`, port 2722; server `SEASON_PHASE_FORCE` through the admin weather override):
1. Desktop at `deep_winter`, no snow: the ground sample at a fixed open-grass point has b ≥ r (cool), and the
   seasonal light applied (`snapshot().seasonLook`); `info().programs` equals the `summer` run.
2. `late_winter`: flower meshes drawn at the late-winter share, petal scale applied; back at `summer` the template
   positions hash equals the baked hash.
3. `spring` at progress 0.2: oak canopy sample greener than at `summer`.
4. `WEATHER_FORCE=rain:0.8` at noon: sun intensity ≤ 40 % of clear, no new program, frame calls within +1 of clear.
5. Pixel 7: the same at `deep_winter` and in rain, no context loss, zero console errors.

**Needs owner.** A taste veto on the cold winter look (question 4); no decision blocks building.

---

### MQ. Moderators, reports and seats: three QA fixes

**Pitch (for the owner and moderators).** A moderator clearing up after a troll can act quickly without being
chat-muted by the game's own abuse rule. Reporting a gathering three times, reconnecting and reporting three more
no longer works. And one address can no longer hold a whole room's seats for 15 seconds.

**Why now.** All three were found by cycle 08 QA's abuse probes and left open (backlog, proposed). The first one
bites exactly when moderation matters most. The third is worse than the backlog row says (below).

**How it works.**
1. **Moderators and the auto-mute** (`server/src/moderation/moderators.ts` l.349-351). Today the `mod` bucket
   (6, then 1 per 5 s: `config.ts` l.119) feeds `noteRateLimited`, and 8 rejections in a minute
   (`abuseStrikes`, l.195) chat-mute the caller for 5 minutes, moderator or not. Fix: a rate-limited `mod`
   action from a **listed and live-checked moderator** (`isModerator` and the existing `sessionIsModerator`) does
   not call `noteRateLimited`; it is still refused and still audited (sampled) as today. Non-moderators' floods
   still strike. **Skip this item if cycle 09 QA has already fixed it.**
2. **Gathering reports per profile** (`server/src/gatherings/index.ts` l.426). `rateLimiter.take(sid, 'report')`
   becomes `take(\`report:${pid}\`, 'report')`, so a reconnect does not refill it. Player reports through
   `WorldRoom.on()` (l.455) are keyed by session too; changing them would edit `server/src/rooms/*`, which the
   binding rules forbid, so MQ records that as a known limit instead (bounded by the `report` bucket, 3 then 1 per
   minute, and by the `auth` per-address bucket for new guests).
3. **Matchmake seats** (`server/src/http/addressLimits.ts`). Each `POST /matchmake/*` reserves a seat for 15 s
   (Colyseus 0.18 default) before any session check. The per-address bucket allows a burst of **60**
   (`config.ts` l.91), more than a room's **50** seats (`maxClientsPerRoom`, l.42). So, from reading the code (not
   tried), one address can fill the room's seats with reservations; Colyseus then creates a second room instance,
   and **real arrivals during those seconds land in an empty instance and do not see the people already there**.
   Fix without touching `rooms/*`: a second, short per-address bucket on the same path (proposed
   `matchmakeBurst: { capacity: 10, refillPerSecond: 0.5 }`), so at most about 17 reservations per address can be
   outstanding in any 15 s window; the 60-per-minute bucket stays for households behind one address. Plus
   `COLYSEUS_SEAT_RESERVATION_TIME` documented in `.env.example` and left at 15 (a lower value is a later,
   measured call).
- **Shared:** `config.ts` `rateLimits.matchmakeBurst` (append). No protocol change. **No migration.**

**Abuse and honesty.** All three tighten. The moderator exemption is only for listed moderators passing the live
session check; a forged or guest "moderator" still strikes.

**Phone rules.** None (server only).

**Size.** S, about 1.5 builder-days (0.5 each, tests included).

**Risks.**
- **Mobile carriers share addresses (CGNAT).** The burst bucket must not refuse ordinary arrivals: 10 joins at
  once from one address, then one every 2 s, is far above a household and the post-deploy reload wave (VR). The
  load-clients script's `--spread-addresses` keeps the load tests honest.
- **Moderator exemption as a loophole.** Only the strike is skipped, never the rate limit.

**Dependencies.** None. MO's code and GA's code are both merged.

**Suite.** Server tests carry it (`server/test/`): a listed moderator bursting 30 actions is refused but not
muted; a non-moderator bursting is muted as before; gathering reports 3 → reconnect → refused; 70 matchmake POSTs
from one address in one second: the 11th is 429 and no second room instance is created; `--spread-addresses`
load test unchanged. The cycle 08 abuse probe script (`scripts/qa-probes-08.mjs --only mo,ga,ip`) re-run as
acceptance.

**Needs owner.** No.

---

### MM. Know the server's memory, and a Gazette that reads the whole week

**Pitch (for the owner).** `GET /api/admin/disk` also answers "Memory: 512 MB used of 1 GB (peak 640 MB this
week); database engine 210 MB, JavaScript 180 MB". The server log says the same once a day next to the disk line,
and warns at 80 %. The backup route says before it starts whether it will fit. And the Sunday Gazette is compiled
from every event of the week, not the first 5,000.

**Why now.** The builders saw 470-680 MB resident with an **empty** world against a 1 GB machine. Nobody knows
what the live server uses, what part is the embedded database (PGlite runs Postgres in WebAssembly, whose memory
grows and is not handed back), what part is JavaScript, or how close a busy evening comes to the limit. An
out-of-memory kill drops everyone and, during a write, risks the database. It also decides whether DW's backup
download can ever run on the live machine (see "Where we are"). Measuring is cheap; scaling to 2 GB costs money
and is the owner's call (owner question 2), so the numbers come first.

**How it works.**
- **Measure** (new `scripts/memory-profile.mjs`): start the production build on a fresh world and on a seeded
  world (the DW seeding helper) and log `process.memoryUsage()` (rss, heapUsed, external, arrayBuffers) after each
  boot step: PGlite open, migrations, services, first room, 10 load clients, a Gazette compile, a disk report, a
  backup. Output a table into the brief's notes and `docs/DEPLOY.md`. This answers "where do 500 MB go".
- **Report** (`server/src/housekeeping/index.ts`, `server/src/http/admin.ts`): a `memory` block in the disk report
  (rss, heap, external/arrayBuffers, peak since boot, sampled every tick the scheduler already runs), the daily log
  line, a warning above `MEMORY_WARN_PCT` (default 80 % of the machine; machine size from `/sys/fs/cgroup/memory.max`
  when present, else `os.totalmem()`). The backup guard's 850 MB ceiling becomes 85 % of that same figure, so a
  2 GB machine needs no code change.
- **Trim only what the measurement names.** The committee expects two levers and asks the builder to try them
  with numbers, not on faith:
  - a V8 heap cap (`NODE_OPTIONS=--max-old-space-size=…` in `fly.toml` `[env]`, not the Dockerfile) if the heap
    turns out to be most of it;
  - fewer large reads into PGlite's memory. The Gazette's `range()` pulls up to 5,000 full rows at once.
- **The Gazette reads the whole week** (`server/src/persistence/index.ts`, `server/src/gazette/index.ts`): a
  paged reader (`rangePages(from, to, pageSize = 1000)` by `id`, ascending) and a compile that folds each page into
  its counts (kinds, unique visitors) and keeps only the events a template can cite (significance ≥ 1 plus the few
  each trivia template samples). No `LIMIT 5000` truncation; memory bounded by the page. DW's 4,000-a-week warning
  (R14) stays as a signal but is no longer a cliff.
- **Persistence exception.** As DW's R12, MM needs one ruled exception: one appended method on the events
  repository in `persistence/index.ts` (and its Postgres twin). `migrations.ts` untouched. **No migration**: the
  `world_events (ts)` index exists (cycle 09 DW), and paging by `id` within a `ts` window uses it.

**Abuse and honesty.** Admin token only, as every admin route. No player data in the memory line.

**Phone rules.** None (server and scripts).

**Size.** M, about 2.5 builder-days (measure 1, report and guard 0.5, Gazette paging 0.75, docs 0.25).

**Risks.**
- **Measurement in a loaded sandbox is noisy.** Report ranges over three runs, and say so.
- **A heap cap set too low** makes GC thrash or crashes earlier; only set it with the measurement and a load test
  at the cap.
- **Gazette output changes** for weeks over 5,000 events (that is the fix). For smaller weeks the issue must be
  byte-identical: a test compiles the same seeded week both ways.

**Dependencies.** None. Shares `server/src/gazette/` with SD (SD adds a template only; MM merges first).

**Suite.** Server and unit tests (paged reader on 12,000 seeded events equals the unpaged one minus truncation;
same issue for a 3,000-event week; memory block present and admin-only; guard ceiling scales with the machine
size). The profile script's table is the acceptance artifact.

**Needs owner.** Owner question 2 (2 GB costs money; only on the live numbers).

---

### SD. The Seed House garden (stage 1: shared plots, no house interior yet)

**Pitch.** In front of House 4 there is now a low seed box on a post, "The Seed House — take a packet, plant it,
water each other's". Once a day I can take a seed packet. Beside it, six garden plots: I plant mine in a free one.
Anyone can water any plant once a day. A plant grows over real days, and **it only flowers if at least two
different people watered it**. In late winter the packets are snowdrop and crocus bulbs; from March, tulips and
daffodils; in summer, sunflowers. When the first flower of the season opens, the Gazette says "The first tulip
opened in the Seed House garden, watered by 3 residents." No names, no plot owners, nothing to squat.

**Why now.**
- Every committee since cycle 03 has called it the best together feature that **does not need people online at
  the same time**: I plant in the morning, someone else waters in the evening. With few, scattered visitors, that
  is the honest kind of togetherness.
- Cycle 09 scheduled it as the spring headline for cycle 10. Spring starts 1 March, and the plots work through late
  winter with bulbs, so shipping in February loses nothing.
- It gives SG's season-following flower look a second use and gives the Gazette real, server-counted news.

**Why stage 1 is the garden, not the house.** Opening House 4 as a room (the Post House pattern, `postHouse()` in
`world/buildings.ts`) widens its door collider and changes `COLLIDERS`. The level-0 movement fixtures
(`shared/test/fixtures/moves-level0.json`, `server/test/fixtures/moves-level0-room.json`) are treated as never
re-recorded, and the meadow gateposts showed that even two small colliders change them (backlog,
`MEADOW_DECOR_SOLID`). Plots and a seed box that are **interactables without colliders** change `worldDataHash`
(interactable anchors, `api.ts` l.97-103), as expected, and **no movement fixture**. The interior is stage 2, with
its own fixture ruling.

**How it works.**
- **World data** (station entries appended in `shared/src/activities.ts`, which become interactables;
  `shared/src/world/interactables.ts` only if the outdoor anchor needs it): `station_seed_box` and
  `station_plot_1..6` in House 4's front garden, placed
  where building is already refused around the closed cottage (`shared/src/building/protected.ts`), with a test
  that no plot rectangle overlaps buildable land or a path, and a server start-up check that a plot with a live
  piece on it is skipped (logged). Non-solid, so collision, navigation and fixtures are untouched. Needs an
  orchestrator ruling for `shared/src/world/*` (never-touch list).
- **Server:** a new `server/src/garden/index.ts` registered through the service hooks (the GA pattern; one line in
  `services.ts`; `WorldRoom.ts` not edited; messages routed as `routeMenuOrders` does).
  - `C2S.gardenTake {}`, `C2S.gardenPlant {plotId}`, `C2S.gardenWater {plotId}`; each checks joined player,
    plain-object payload, same room, **server** position within the interactable radius, not banned / build-banned,
    the `garden` rate limit per profile.
  - One packet per profile per UTC day; one planted plant per profile at a time; one watering per profile per
    plant per UTC day.
  - Growth: seed → sprout → bud → flower on days with water; a flower needs **≥ 2 distinct waterers older than
    30 minutes** (the Workshop's profile-age rule, so fresh guest tabs cannot make a bloom alone) and a planter
    counts as a waterer. A plant with no water for 3 days withers and frees the plot; a flower stays 5 days, then
    goes to seed and frees the plot. What a packet holds follows `seasonPhaseAt` (server time).
  - Storage: `world_kv` `garden:plot:<id>` (stage, kind, times, waterer ids — never shown) and `world_sets`
    `garden:packet:<day>`. **No migration.**
  - `S2C.garden {plots}` on join and on change (stage and kind only; who planted or watered is never sent).
  - Gazette: a `garden_bloom` world event (significance 1) for the season's first bloom of each kind, and a
    template in `server/src/gazette/templates.ts` with counts only.
- **Shared:** `protocol.ts` append (three C2S, one S2C), `config.ts` `garden` block and `rateLimits.garden`,
  `memory.ts` event kind.
- **Client:**
  - a new `client/src/world/Garden.tsx`: one `InstancedMesh` per growth stage using existing materials; flower
    heads use SG's bed flower geometry by phase;
  - the seed box and plots are `station` interactables (the `STATIONS` registry in `shared/src/activities.ts`
    l.63), so the existing interact → `activity` panel route (`client/src/player/interaction.ts` l.360-363,
    rendered in `Hud.tsx`) opens them and `client/src/player/*` needs no edit. The garden's buttons (Take a packet
    / Plant / Water) live in that panel. Stations are interior-anchored today (`interiorId` + `anchor`); an
    outdoor anchor is a small addition the brief must size in its first hour, and if it touches
    `shared/src/world/interactables.ts` it falls under the ruling above.

**Abuse and honesty.**
- **Squatting:** no plot is owned; one plant per profile; unwatered plants wither in 3 days.
- **Farming blooms with alts:** waterers must be profiles older than 30 minutes, and a bloom only puts a count in
  the Gazette; there is nothing to win.
- **Privacy:** who planted or watered is never shown, sent or announced.
- **No text**, so no moderation surface. Real people only: no keeper waters plants.

**Phone rules.** One new world component, created when the first `S2C.garden` arrives (never in the first frame),
≤ 4 draw calls (one per stage) using existing materials, zero new programs, ≤ 2,000 triangles in all.

**Size.** M, about 4 builder-days (world data and checks 0.5, service 1.5, client 1.25, Gazette and suite 0.75).

**Risks.**
- **World data next to player pieces.** The placement test and the start-up skip cover it.
- **Slow reward.** Growth over real days needs a `GARDEN_DAY_MS` test override, never on in production
  (`env.ts`, the `GATHERINGS_*` pattern).
- **A second new server service on a 1 GB machine.** Small (a few kv rows); MM measures before it merges.
- **Nobody comes.** Then plots wither quietly and nothing claims activity. That is honest.

**Dependencies.** Visual only on SG (bed flower geometry; an interface commit **SG-0** exporting
`bedFlowers(phase, stage)` from `client/src/build/seasonalMeshes.ts` lets SD start at once). Gazette after MM.

**Suite** (`e2e:seedhouse`, port 2723, `GARDEN_DAY_MS=60000`):
1. A (desktop) takes a packet and plants; a second packet the same day is refused; B (Pixel 7) sees the sprout.
2. B waters; A waters again the same day: refused; next "day" both water → flower; a solo plant with only A's water
   stays a bud.
3. A guest profile younger than 30 minutes waters: counted as water, not as a distinct waterer.
4. A forged `gardenWater` from 30 m away and a forged plot id are refused; no planter or waterer id in any frame.
5. Phone: no garden mesh before the first `S2C.garden`; ≤ +4 calls; zero console errors.

**Needs owner.** No.

---

### SG. Garden pieces for spring: flower bed and window box; planters rest in winter

**Pitch.** The Garden palette has two new pieces: a **flower bed** (1 × 2 m) and a **window box** under a window.
Both follow the season: bare soil in deep winter, snowdrops in late winter, crocuses and daffodils in March, tulips
in April and May, summer flowers, then asters. My existing planters stop blooming in the snow: green leaves in
winter, flowers again in spring.

**Why now.** Cycle 09 held it for exactly this cycle ("for April, on TW's phases"). Holiday pieces stopped being
placeable on 6 January and there is nothing new to build for spring. Players' planters still bloom in the snow
(the README note TW left).

**How it works.**
- **Shared** (`shared/src/building/catalog.ts`): `flower_bed` and `window_box` appended after `snowman`
  (`PIECE_KINDS` l.74-83); the kind-order pin in `shared/test/seasonalPieces.test.ts` (l.74) extends to the first
  62 kinds. The window box uses a new mount band under window sills, accepted only on window walls, by the existing
  door/window rule in `validate.ts`. No `seasonal` placement gate: placeable all year. Needs the same orchestrator
  ruling for `shared/src/building/*` that cycle 08w's winter kinds had.
- **Client:**
  - meshes in `client/src/build/seasonalMeshes.ts` by phase, reading the phase from `client/src/net/weather.ts`
    (not `seasonLook.ts`, which stays SL's), exporting `bedFlowers(phase, stage)` as interface commit **SG-0**;
  - the planter (`build/meshes.ts` l.331) picks a resting look in `deep_winter` / `late_winter`;
  - a phase change re-groups those kinds' instances once (`BuildLayer.tsx` already rebuilds groups on piece
    changes).
- **Cut from the cycle 09 proposal:** the bird feeder (it needed new ambient birds at feeders in `Life.tsx` and a
  third piece's draw calls).
- **Server:** nothing beyond the catalog (placement rules, caps, rate limits as every piece). **No migration.**

**Abuse and honesty.** No text. All existing placement rules. Helpers place them as any furniture.

**Phone rules.** Each new kind/style is its own build group (cycle 08w ruling): ≤ +4 draw calls in a staged garden
scene on every tier; zero new programs; per-piece triangle caps (flower bed ≤ 600, window box ≤ 400). Built pieces
may appear in the first frame like any built piece (existing ruling).

**Size.** M, about 3 builder-days (catalog and window-sill rule 1, meshes by phase 1.25, planter rest and suite
0.75).

**Risks.**
- **Changing how existing planters look** in winter. Appearance only, back in spring; README note; easy to drop.
- **Kind order on the live wire:** append only, pin extended, as cycle 08w did.
- **The window-sill band** must not let a box hang over a door; a validate test per wall style.

**Dependencies.** TW's phases (merged). Provides SG-0 to SD.

**Suite** (`e2e:spring-garden`, port 2725): place each piece by the real UI on desktop and phone; the window box
refused on a plain wall and a door wall; phase forced `deep_winter` → `spring` changes the meshes with `programs`
unchanged; the planter rests in winter; zero console errors.

**Needs owner.** No.

---

### PO. Phone overlays that leave you visible

**Pitch.** On my phone, the arrival card, the gathering note and other prompts sit where they don't hide my own
character or a name tag. When I open Settings in landscape, the arrival card steps aside instead of being cut off
under the sheet. In Edit character, the Cancel / Save bar no longer covers the "Bottoms" heading. On the map, a
"Now: Piano night" label never sits on top of a place name.

**Why now.** Five cosmetic findings from cycle 08 QA's phone review (backlog, proposed), all on the device the owner
plays on. Individually small; together they are what a newcomer on a phone sees first.

**How it works (client only).**
- **Arrival card** (`ui/TodayCard.tsx` inside `ControlsHint`, `ui/today.css`): on touch portrait, the hint and card
  sit in the top band under the top bar (or are capped to the area above the character's projected head, measured
  once per layout from the camera's focus), not across the screen centre; hidden while any sheet is open.
- **Gathering note and other prompts** (`ui/GatheringToast.tsx`, `ui/promptSlot.ts` consumers, `ui/ui.css`): in
  landscape, anchored to the free side of the screen, clear of the character's box.
- **Edit character** (`ui/CustomizationScreen.tsx`): the sticky action bar reserves its height in the scroll area
  (padding-bottom), so the last section's heading and chips scroll clear of it.
- **Map "Now:" labels** (`ui/panels/MapPanel.tsx` l.194, l.362): gathering labels join the place-name collision
  pass with lower priority, falling back to the short "Now" label as the home-pin labels already do.

**Abuse and honesty.** None.

**Phone rules.** DOM and CSS only; checked with `elementFromPoint` at 390×844 and 844×390 against the own
character's projected box, the joystick, the action, jump and camera buttons, toasts, top bar and bottom nav.

**Size.** S, about 1.5 builder-days.

**Risks.** Moving the arrival card changes what `e2e:arrival` and `qa-phone-08.mjs` measure; update their expected
rects in the same brief.

**Dependencies.** None. Touches no file in MQ, MM, SL, SG or SD.

**Suite** (`e2e:overlays`, port 2726): with each prompt due in turn, the character's projected centre is not
covered at 390×844 and 844×390; Settings open in landscape hides the card; Edit character's last heading is
reachable and visible above the bar; map labels do not overlap (bounding boxes); zero console errors.

**Needs owner.** No.

---

### TS. Steadier tests: geometry timeouts, roof-aware walk helpers, walk tolerances

**Pitch (for builders and QA).** `npm test` passes on a loaded machine. Every walk helper in the browser suites
knows that a tap on a roof walks to that building's door, and says so when it gives up. Walk comparisons use a
tolerance that matches how the game actually moves.

**Why now.** Every builder and QA run pays for these: several shared geometry tests (terrain, meadow, margins,
helpers, roof outline, `client/test/mapLabels.test.ts`) time out at vitest's 5 s default under load (no
`testTimeout` in `vitest.config.ts`; FT's QA note in README); `e2e-ui`'s `goInteract` (l.96) clicks the ground
part-way to a target and knows nothing of roofs (1 failed run of 3); `scripts/lib/browser.mjs`'s hop ends with
`last null` and no reason when every tap near a target is on a roof (l.205); and walk-end comparisons vary by
centimetres (cycle 09 builders).

**How it works.**
- **Unit tests:** profile the slow files once; where a test rebuilds a pure shared cache per case, build it once per
  file (`beforeAll`); give the genuinely heavy whole-island tests an explicit per-file `timeout` (20 s) with a
  comment, never a global raise. A CPU-time budget assertion stays behind `PERF_STRICT=1`, as FT did for the
  overlay test.
- **Walk helpers:** `goInteract` reuses `browser.mjs`'s roof-aware hop instead of its own ground clicks; the hop's
  failure message names the cause ("every tap within 3 m of the target hit a roof: <ids>"). `scripts/lib/*` was
  FT's last cycle; free now.
- **Walk tolerances:** a short note in `scripts/lib/` and the two suites that compare walk ends (seasons, rain):
  compare against a reference walk in the same run with ±0.1 m, derived from the server tick (20 Hz × walking
  speed), instead of ±0.05 m.
- Also folds two old backlog rows if time allows: the guest-book-through-a-wall refusal seen in a browser
  (`e2e:homedoor`), and a storey 1 → 2 flight in `e2e:stairs`.

**Abuse and honesty.** None. **Rule:** no test is weakened to pass; every timeout raise names the measured cost.

**Phone rules.** None.

**Size.** S, about 1-1.5 builder-days.

**Risks.** Fixing tests while QA runs: the brief must coordinate (touches `scripts/lib/*` and `scripts/e2e-ui.mjs`
only, plus test files).

**Dependencies.** None; avoid running in parallel with a QA pass that uses `scripts/lib/*`.

**Suite.** `npm test` green 5 runs in a row with four busy-loop burners; `e2e-ui` 3 of 3.

**Needs owner.** No.

---

### AL. The island almanac (with the weather override log)

**Pitch.** At the Town Hall archive, an **Almanac** page shows the last fortnight: each day's weather in small
icons, hours of snow and rain, the first snow of the winter, the first rain of spring, and how many snowmen
residents built (a count, no names). The Gazette gets an occasional line: "It rained for 9 hours this week, mostly
on Tuesday."

**Why now (and why it ranks last).** Weather is a pure function of time, so the past can be recomputed without
storing anything, and spring rain arrives on 1 March. But cycle 09 held AL "after RA has run a spring", and its
record needs one thing that does not exist yet: a log of admin and env weather overrides (`weather:overrides`;
nothing in `server/src` writes it today), so a forced snow for a screenshot is never told as weather. That log only
helps from the day it ships.

**How it works.** As in the cycle 09 proposal: `server/src/weather/almanac.ts` recomputes days from `weatherAt`,
`snowCoverAt` and RA's `wetnessAt`; the weather service appends each override's start and end to `world_kv`
(capped); a `snowman_built` world event (significance 0) from `building.place`; `GET /api/almanac` (session, the
`rest` limit); templates `first_snow`, `first_rain`, `weather_week`; an Almanac tab in `GazettePanel.tsx`. **No
migration.**

**Abuse and honesty.** Aggregates only; operator weather marked "set by the island's keeper" or left out.

**Phone rules.** None in the world (a panel); 390 px layout check.

**Size.** S-M, about 2 builder-days (the override log alone: about 0.5).

**Risks.** `GazettePanel.tsx` and `server/src/gazette/` are touched by MM and SD this cycle.

**Dependencies.** RA (merged). After MM in the Gazette.

**Suite** (`e2e:almanac`, port 2727): the almanac lists the server's computed days; a forced rain appears marked
as set; the first-rain line only when a real first rain is in range; 390 px layout; zero console errors.

**Needs owner.** No.

---

## Recommended slate (five)

| Merge order | Code | Size | Can start | Why in |
|---|---|---|---|---|
| 1 | **MQ** Moderators, reports and seats | S (1.5) | now | Three open QA findings, one of which can split arrivals into an empty instance. Server only, small, merges first. |
| 2 | **MM** Memory and the whole-week Gazette | M (2.5) | now | The live machine's biggest unknown; decides whether backups work there and whether 2 GB is needed. Numbers before SD adds a service. |
| 3 | **SL** Seasons you can read | S-M (2) | now | On screen every day for everyone; ready before 15 February (snowdrops) and 1 March (spring, rain). Client-only tuning. |
| 4 | **SG** Garden pieces for spring | M (3) | now (ships **SG-0** in its first half day) | Building depth for spring, held for this cycle; fixes planters in the snow. |
| 5 | **SD** The Seed House garden, stage 1 | M (4) | now, on **SG-0** for the flower look | The spring headline: together without being online at once. |

**Total ≈ 13 builder-days.** If capacity is short, drop SG first (SD's plots still flower with a placeholder head)
and take **PO** (1.5) in its place, which keeps the slate at about 11.5.

**No migration** anywhere (#8 stays free). **One new server service** (SD's `garden`). **Interface commit:** SG-0
(the `bedFlowers(phase, stage)` export in `client/src/build/seasonalMeshes.ts`), so SD can build its look in
parallel. **Rulings needed from the vetter:** SD may add an outdoor station anchor (in `shared/src/activities.ts`, and in
`shared/src/world/interactables.ts` only if needed); SG may append
two kinds to `shared/src/building/catalog.ts` and add the window-sill rule in `validate.ts`; MM may add one method
to the events repository in `server/src/persistence/index.ts` (the R12 pattern).

**Why this slate.**
- **It finishes what cycle 09 started.** The seasons and rain exist but do not read as intended; SL makes them land
  before they matter most.
- **It looks after the live machine.** Moderators can moderate, seats cannot be hoarded, and the owner learns what
  the server's memory actually is (MQ, MM).
- **It gives spring something to do, together.** SG to build, SD to share, both following the season the world
  already shows.
- It keeps the phone rules: zero new programs; SL changes uniform values only; SD adds ≤ 4 calls created after the
  first garden message; SG ≤ 4 calls in a staged garden.

**Shared files in the slate, and who goes second.**

| File | Briefs | Rule |
|---|---|---|
| `shared/src/config.ts` | MQ (`rateLimits.matchmakeBurst`), SD (`garden` block, `rateLimits.garden`) | append-only, own blocks, merge order |
| `shared/src/protocol.ts` | SD (three C2S, one S2C) | append-only |
| `shared/src/memory.ts` | SD (`garden_bloom`) | append-only |
| `shared/src/building/catalog.ts`, `validate.ts`, `shared/test/seasonalPieces.test.ts` | SG only (ruling) | append kinds; pin extended to 62 |
| `shared/src/world/interactables.ts` | SD only, if the outdoor anchor needs it (ruling) | append; `worldDataHash` changes by design; no collider |
| `server/src/moderation/moderators.ts`, `gatherings/index.ts`, `http/addressLimits.ts` | MQ only | — |
| `server/src/housekeeping/index.ts`, `http/admin.ts` | MM only | — |
| `server/src/persistence/index.ts` | MM only (ruling, one method) | — |
| `server/src/gazette/index.ts` | MM (paged compile) | MM first |
| `server/src/gazette/templates.ts` | SD (`garden_bloom`) | after MM; own template |
| `server/src/services.ts` | SD (one line) | — |
| `server/src/env.ts`, `.env.example`, README env table | MM (`MEMORY_WARN_PCT`), SD (`GARDEN_DAY_MS`), MQ (`COLYSEUS_SEAT_RESERVATION_TIME` documented) | own rows |
| `client/src/world/seasonLook.ts`, `env.ts`, `Snowfall.tsx`, `Nature.tsx` | SL only | — |
| `client/src/build/seasonalMeshes.ts`, `meshes.ts`, `BuildLayer.tsx` | SG (SG-0 first) | SD imports SG-0 only |
| `client/src/world/Garden.tsx` (new), `client/src/world/World.tsx` (mount line) | SD | — |
| `shared/src/activities.ts` | SD (garden stations, outdoor anchor) | append-only |
| `client/src/ui/Hud.tsx` (activity panel) | SD (garden buttons) | — |
| `docs/DEPLOY.md` | MM (memory), SD (garden note) | own sections |
| `package.json`, `scripts/e2e-all.mjs` | SL 2722, SD 2723, SG 2725 | one line each, port order, `ifExists: true` |

**Never touched by the slate:** `server/src/rooms/*`, `server/src/persistence/migrations.ts`, `shared/src/collision.ts`,
`levels.ts`, `jump.ts`, every movement fixture, `client/src/player/*` (cycle 09 rule 11, restated).

**Suites:** `e2e:seasonlook` (SL), `e2e:spring-garden` (SG), `e2e:seedhouse` (SD); MQ and MM are server tests plus
the cycle 08 probe script and MM's memory table. QA runs `e2e:all` once at `SEASON_PHASE_FORCE=late_winter` and once
with `WEATHER_FORCE=rain:0.8` at noon, so every suite also passes in the new looks.

**Deploying.** As before, each merged brief is a deploy candidate only after the combined QA run; `fly deploy` stays
the owner's. SL should be live before 15 February; SG and SD before 1 March if possible.

## Hold for later

- **PO** Phone overlays: first in line if capacity frees up (it touches nothing in the slate); otherwise cycle 11.
- **TS** Steadier tests: best done by the next QA worker as part of its pass, not in parallel with one.
- **AL** The almanac: cycle 11, after a few weeks of real spring rain. **If the vetter has half a day spare, take
  AL's override log alone now** (weather service + `world_kv`), so the record is trustworthy from 1 March.
- **SD stage 2** (House 4's interior, the Post House pattern): after stage 1 has had real use, with an explicit
  ruling on re-recording the level-0 movement fixtures for the door collider.
- **HI** Hello, newcomer: still held. There is no evidence visible from here that MO has been used by real players
  (moderator actions are behind the admin token). Owner question 3 asks for the numbers that would release it.
- **KS** Keepsakes from gatherings: still held, for the same reason with GA (attendance is behind the admin token).
  If gatherings turn out to draw two or more people, KS is S-M on `activity_notes` + `world_sets`.
- **RP** Repaint a placed piece: still good filler. Held because SG already edits the building code this cycle and
  a second editor of `BuildUi.tsx` / `server/src/building/index.ts` adds merge risk for a nice-to-have.
- **SH** Shop hours and shops on the map: held behind CU (owner question 1). If the owner closes CU as recommended,
  SH can be proposed on its own merits next cycle (it never needed a currency).
- **SF** Snowball fights: parked to the November 2027 cycle (cycle 09 R3). Nothing changed.
- **Adaptive quality** from phone readings: still needs the readings summary (owner question 3).

## Considered and rejected (this cycle)

- **Snowdrops, crocuses and blossom as new instances.** Ruled out by cycle 09 R9 (phone triangles for a cosmetic);
  SL scales the existing templates instead.
- **Puddles, splashes, wet reflections.** New shader work, desktop-only at best.
- **A darker rain shader** (changing the snowfall program's source). Uniform values do it without a recompile on any
  phone.
- **Scaling the machine to 2 GB now.** Costs money and is unmeasured; MM measures first (owner question 2).
- **A nightly server restart to "free memory".** Disconnects everyone and hides the cause.
- **Lowering the per-address matchmake cap to 10 a minute.** Phones on mobile carriers share addresses; a short
  burst bucket protects seats without refusing households.
- **Opening House 4's interior in stage 1.** Moves a door collider and the level-0 movement fixtures (above).
- **Owned garden plots.** Squatting and griefing; shared plots with one plant per profile avoid both.
- **Names of planters and waterers in the Gazette.** Shows who was on when; counts only.
- **A Valentine's period.** Nobody asked; the owner asked for seasons and weather.
- **Raising vitest's global timeout.** Hides real hangs; per-file timeouts with measured reasons instead.
- **An outside device lab (paid browser-testing service).** Paid external service; real devices stay the owner's.
- **Automatic removal of holiday pieces left up.** Contradicts the owner's 3 December ruling (TD only reminds).

## Questions for the owner (four)

1. **Currency (CU), the promised revisit.** Cycle 09 R4 kept it out until "cycle 10, with MO and GA in real use".
   We still cannot see any real use, menus work without money, and every currency design so far needs a ledger,
   anti-farming rules for free guest profiles and a migration (cycle 08 proposals, CU: L, 6+ days).
   *Recommended: no currency, and close the standing revisit. Prices stay "for show" as the menu says. Reopen only
   if you ask for it, or if players start trading things in a way a currency would serve. Shop hours (SH) is
   unblocked from it and can be proposed on its own. Reversible: a future cycle can still propose one.*
2. **Memory on the live machine.** If MM's memory line shows the live server near its 1 GB, the fix is
   `fly scale memory 2048`, which costs money. *Recommended: do not scale now. After MM ships, read the disk report's
   memory line after a week; scale to 2 GB only if the weekly peak is above 800 MB or a backup is refused for
   memory. Otherwise stay at 1 GB.*
3. **Numbers only you can see.** Phone readings, moderator actions, gathering attendance and visitor counts are
   behind the admin token. HI, KS, adaptive quality and the rain-on-phones rule all wait on them. *Recommended: in
   mid-February, paste a short summary into the cycle 11 inputs: `GET /api/admin/disk` (with MM's memory line),
   `GET /api/admin/perf` phone medians by `precip`, how many gatherings had two or more people, and roughly how many
   moderator actions you took. Counts only, no ids or names.*
4. **The look of winter (taste).** SL makes deep winter cool and frosted (grey-olive grass, bare-looking grey-brown
   trees, cooler light) instead of today's warm straw. *Recommended: yes to the cool look, keeping pines and bushes
   green so it never looks dead; glance at it once on your Pixel after deploy. Overturning it is a table change in
   one file.*
