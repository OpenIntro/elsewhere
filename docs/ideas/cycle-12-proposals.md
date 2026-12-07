# Cycle 12 — Ideas committee proposals

Date: 2026-12-06. Read-only pass on the integration tree `011a847` ("Merge branch 'cycle11-qa'"), which holds all of
cycle 11 (JR, ST, PO, TQ, GT, SG) and the cycle 11 combined QA (test-side fixes, probes, notes; no product change).
Nothing was built, tested or launched for this file: the committee read code, `git log` and the documents.

**A follow-up worker is already on the tree** (branch `cycle11-sg2`, from `011a847`): the stale-tab crash on unknown
piece kinds with a protocol version bump, the window box's refusal text, the window piece's own flower box in winter,
and a retake of the `springgarden` winter shots. **None of that is proposed again here.** Its working tree touches
`client/src/build/{BuildLayer.tsx,sync.ts}`, `shared/src/config.ts`, `shared/src/building/validate.ts`,
`shared/test/seasonalPieces.test.ts`, `scripts/e2e-springgarden.mjs` and `scripts/qa-phone-11.mjs` so far, and will
likely touch the piece meshes (`client/src/build/{meshes,bloomPieces}.ts`) for the window piece's box. Every candidate
below names where it meets those files.

Sources:
- `docs/ideas/README.md`, `docs/ideas/backlog.md` (every proposed / parked row, in particular the eleven rows the
  cycle 11 combined QA added), `docs/ideas/cycle-11-proposals.md` (format), `docs/ideas/cycle-11-decisions.md`
  (section 3 binding rules, R1-R13, section 9 verdicts: **AL** parked to cycle 12, **SI** parked under D1 / R11),
  `docs/DEPLOY.md` ("Before you start": cycle 10 then cycle 11, dates), README "Testing" (*Cycle 11 Brief ST*,
  *Cycle 11 tree*, *The merge gate*) and "Not verified" (the five cycle 11 entries and *Cycle 11 (QA notes)*);
- code read to size the work:
  - shared: `memory.ts` (`WorldEventKind` ends at `'garden_bloom'`), `protocol.ts` (`API` l.1062; `GardenPlotView`
    l.1419 with `mine` / `wateredByMe` sent only to the player concerned), `weather.ts` (`weatherAt` l.96,
    `snowCoverAt` l.120, `wetnessAt` l.142, `seasonPhaseAt` l.226), `activities.ts` (`gardenStations()`: box and six
    plots, radius 1.1, l.108-125), `config.ts` (`rateLimits.build` 8, 2/s l.105; `moderation.abuseStrikes` 8 in
    `abuseWindowMs` 60 s, l.203-204);
  - server: `weather/overrideLog.ts` (one `world_kv` row, capped at 500; `logEnvOverrideAtBoot` writes **nothing**
    on a boot without env forces), `weather/index.ts` (`createWeather` l.142, the model only when `WEATHER_ENABLED`),
    `services.ts` (weather l.100-101, building l.81, garden l.121), `building/index.ts` (`place` refuses
    `rate_limited` at l.1022, `remove` l.1104, `clear` l.1239, `editText` l.1279 — none calls `noteRateLimited`;
    `menuOrder` l.819 and `takeDownSeasonal` l.1137 do; `onChange` l.977 is how homes and the garden listen),
    `moderation/index.ts` (`noteRateLimited` l.225: 8 strikes in 60 s → a 5-minute chat mute), `gazette/{index,
    templates}.ts`, `http/api.ts` (`/api` under the `rest` limit l.140; `API.today` l.278);
  - client: `world/bloomLook.ts` (the `bare` palette: bed petals `#5b4535`, berries share 0.3 `#b3262e`),
    `world/seasonLook.ts` (`townLookFrame(bloomStage(…))` l.595, the town job l.872), `build/bloomPieces.ts`
    (`bloomPalette` l.61, `bloomStage` l.277), `activities/GardenPanel.tsx` (seed box and plot sheets, one plot at a
    time), `net/garden.ts`, `player/navigation.ts` (`approachPoint` l.593 knows seats only; `walkToInteract`
    l.627 aims at the station position — read only), `ui/TodayCard.tsx`, `ui/today.css` (the landscape slot: right
    of the joystick, left of the jump button, above the nav), `ui/PerfPrompt.tsx` (top-left, l.182-261),
    `ui/promptSlot.ts`, `App.tsx` (`Loading`: "Finding your way back…" l.76, also shown to a brand-new visitor who
    waits "busy"), `world/World.tsx` (`breakdown(top = 15)` l.149), `build/dragQueue.ts` (an honest drag of 16
    waits once on `rate_limited`, l.13, l.166);
  - scripts: `e2e-all.mjs` (54 `SUITES` entries), `lib/suiteMap.mjs`, `perf-baseline.mjs` (`--tier` runs measure
    only and never compare; `DIAG_VIEWS` garden l.124; `breakdown?.(40)` l.470), `e2e-acceptance.mjs` (check 6's own
    ground search l.235-258, not the shared hop), `e2e-blank.mjs` (check 10 l.380-398), `e2e-homedoor.mjs` (seven
    checks), `e2e-rain.mjs` (check 2's layer gate l.322-354), `lib/phone.mjs` ("not on screen" l.234),
    `e2e-leftovers.mjs` (checks 4 and 5), `e2e-gardenlook.mjs` (six checks; check 6 reports the back row),
    `e2e-overlays.mjs` (check 2 is portrait only), every port default in `scripts/` and `package.json`
    (**2770-2779 free**).

Format as in cycles 06-11: sizes are for one builder, **S ≤ 1.5 builder-days, M 2-4, L 5+**. Each candidate gets at
most one new browser suite of ≤ 5 checks (desktop + Pixel 7 touch through `launchBrowser`), on a fresh port block
(proposed: **2770 AL, 2771 GB**; the others add no suite). Every candidate keeps the binding rules of cycle 11
section 3 (R13): server authority; validated, moderated player text; authentication and a per-profile rate limit with
`noteRateLimited` on anything new; no secrets in the client; no simulated players or activity; no paid or external
service; one machine, one process; **no migration and no persistence schema change (`world_kv` only)**; no profile id
to other clients; on tiers `phone` and `safe` **no new shader program, no new real-time light, nothing new in the
first frame**; **no edit to `server/src/rooms/*`, the movement fixtures or `client/src/player/*`**; no `fly.toml`
edit; never skip, loosen or silently retry a test. Perf baseline (rule 8, re-confirmed by cycle 11 QA at every
phase): **programs 48 phone / 38 safe; draw calls 548 / 322** in the default view; rain on phone 49 / 549.

## Where we are

**What cycle 11 delivered (`011a847`, QA'd).** JR (shared-address joins: 30 in from one address within ~42 s),
ST (the `--affected` merge gate, a 6-7 minute seed house suite, the perf view printed), PO (portrait overlays clear of
the character and the way west), TQ (the town's beds, cart and boxes follow the seasons, `TOWN_BLOOMS` reverts),
GT (seeds 10 px, sprouts 14 px, buds 25 px on a Pixel 7; beds drawn in front of the walk end), SG (flower bed and
window box; planters rest in winter). Full pass A (`--jobs 1`, 53 suites) 51 green in 3h 35m; pass B (forced deep
winter, `--jobs 2`) 48 of 51 green in 1h 55m.

**Live versus undeployed.** The owner has deployed **neither cycle 09, 10 nor 11**; live is still the winter
release (cycle 08 / 08w). DEPLOY.md asks for the cycle 10 tree (`9b85599`) **before 20 December** and cycle 11 after
it, ideally by 8 February, after the open-tab ruling (which `cycle11-sg2` now implements). So every "after real use"
condition (HI, KS, SI, R4's mid-February counts) is still waiting on a deploy, not on time. **No player feedback and
no live numbers reach this committee.**

**What cycle 11 QA left open (backlog rows, each with a repro):**
- tests: `--jobs 2` turns `homedoor` 3, `blank` 10 and `rain` red at load 8-12 (each green alone); `acceptance`
  check 6 "no free ground to walk toward rune_2" (1 in 4 runs); a rarer `leftovers` check 4 recurrence at load 5-9
  (and check 5, the House 4 pocket, once in 20);
- perf: two views **not compared with any reference** show a second state — `town_square` at tier phone 54 / 565
  instead of 52 / 686 (2 of 23 runs, both under CPU contention), the garden view 48 / 427 instead of 45 / 472
  (1 of 9);
- abuse: build refusals (`place`, `remove`, `clear`, `editText`) never reach the automatic mute;
- garden: a walker at a back-row plot covers the plant it came for; at camera turn 2, 5 of 6 beds are under House 4's
  roof (R7: measured, not changed);
- phones: in landscape the first-visit hint and card stand over the character; the readings prompt and the portrait
  card share the top-left corner if both are due; 30 **brand-new** identities from one address take ~105 s (the
  `auth` bucket's refill), behind a screen that says "Finding your way back…";
- taste: the town's deep-winter beds read on a phone "close to dead flowers rather than mulch", and the cart's red
  berries on green "read like summer roses" (owner call, D2).

**Parked into this cycle by cycle 11:** **AL** (the almanac, "cycle 12, after cycles 09-10 are deployed") and **SI**
(House 4's interior, "after stage 1 has live use", needs a movement-fixture ruling).

## Candidates

| Rank | Code | Name | Type | Size (builder-days) | Champion → objector | Needs a ruling |
|---|---|---|---|---|---|---|
| 1 | **BM** | Build floods reach the automatic mute (without ever muting an honest drag) | maintenance (abuse) | S (0.75) | community/moderation lead → regular builder | thresholds (Q6) |
| 2 | **GB** | The garden at a glance: a bed map in the garden panels | update (player) | S (1.5) | new player → world/art director | suite shape (Q4) |
| 3 | **PL** | Phone arrival, part two: landscape hint off the character, one corner at a time, an honest waiting screen | update (phone) | S (1.25) | new player → engineer | no |
| 4 | **AL** | The island almanac, winter first (+ the admin compile duplicate) | new feature | M (2.5) | community/moderation lead → engineer | deploy condition (Q1), keys and route (Q2) |
| 5 | **TJ** | Suites that hold under `--jobs 2` (homedoor, blank, rain) | maintenance (tests) | S (1.5) | engineer → community/moderation lead | `scripts/lib` (Q7) |
| 6 | **PV** | Perf views that compare at phone tier and explain a second state | performance | S (1.25) | engineer → world/art director | a tier reference file (Q8) |
| 7 | **FL** | The two open flakes: acceptance 6 (rune_2), leftovers 4 and 5 | maintenance (tests) | S (1) | engineer → new player | no |
| 8 | **WB** | Winter beds that read as winter: a frost look behind a switch (default unchanged) | update (player, taste) | S (1) | world/art director → engineer | live preview query (Q5) |

Mix: player-facing — **AL** (new feature), **GB**, **WB** (updates), **PL** (phone); reliability / test health —
**TJ**, **FL**, **BM**; performance / phone — **PV**, **PL**. Total ≈ **10.75 builder-days**.

Considered and **not proposed** (see "Parked ideas"): **SI** (needs a movement-fixture ruling, which the standing rules
forbid a worker to make), raising the new-guest refill for shared addresses, HI, KS, RP, SF, the faster renderer.

---

### BM. Build floods reach the automatic mute (without ever muting an honest drag)

**Value (community/moderation lead).** Someone scripting hundreds of `build_place` or `build_remove` messages a
second is today simply refused, forever, at no cost to them: their session keeps hammering the room and nobody is
told. With BM such a flood ends the way a chat, garden or take-down flood already does: one automatic five-minute
chat mute with a notice, and a line in the moderation log a moderator can read. A player who builds normally — a
16-piece wall run, a 13-floor area, a one-step undo, a room drag — never notices anything, because the client
already paces itself and BM is proven never to count those.

**Champion: community/moderation lead.** R13 says every rate-limit refusal calls `noteRateLimited`; cycle 11 QA
(qa-probes-11 SG-5) found the four build paths are the exception: 30 placements gave 8 placed and 22 `rate_limited`
and no strike. Building is the one place a modified client can generate the most server work per message
(validation, collision, the 48 m cells), and the first real deploy of cycles 09-11 will put it in front of strangers.

**Objection: regular builder.** "The build bucket is small (8, then 2 a second) and honest drags do hit it:
`client/src/build/dragQueue.ts` waits once on `rate_limited` and resumes, an undo of a 13-floor area sends 13 removes, and helpers
furnish fast. Eight strikes in a minute is a chat mute; muting someone for building is absurd." **Answer adopted:**
build refusals count with a grace: a profile's build refusals note **one strike per `BUILD_REFUSALS_PER_STRIKE`
(proposed 4) refusals in the window**, so 8 strikes need 32 refused build messages in 60 s — a rate only a client
that ignores every refusal reaches (the real client stops after its second refusal per drag). The numbers are a
vetter ruling (Q6) and a server constant; the proof is the real UI's heaviest flows producing **zero** strikes.

**Scope (files likely touched).** `server/src/building/index.ts` (the four refusal sites l.1022, l.1104, l.1239,
l.1279 call a small local `noteBuildRefusal(ctx, sid, C2S.…)` that counts per profile and calls
`moderation.noteRateLimited` every Nth refusal; nothing else in the file), `server/test/building.test.ts` or new
`server/test/buildFlood.test.ts`, `scripts/qa-probes-11.mjs` (the `sg` group's SG-5 expectation: the burst now
gives exactly one mute), README "Moderation and admin" (one sentence) and the backlog row. **Not touched:**
`server/src/moderation/*` (called, not edited), `shared/src/config.ts` (the constant lives in the building service;
`cycle11-sg2` edits `shared/src/config.ts`), `client/*`.

**Abuse cases.** A flood of each of the four messages, junk payloads (each handler takes the `build` token before it
validates anything, so a junk flood is refused and counted like any other; the order is kept), a flood split across two sessions of one profile (strikes are per profile,
as `noteRateLimited` already keys them), a listed moderator's build flood (the cycle 09 QA rule: moderators' own
`mod` floods are exempt, their build floods are not — stated in the README).

**Phone rules.** None (server only).

**Size.** S, about 0.75 builder-day.

**Risks.** Muting an honest builder (the grace above, and the zero-strike proof below); a burst giving more than one
mute (the cycle 09 "one burst, one mute" guard already in `noteRateLimited` holds; a test pins it).

**Verification.** Unit: 31 refusals in 60 s → no mute, 32 → one mute and one notice, the counter resets with the
window, one burst never gives two mutes. `QA_PROBE_PORT=2766 node scripts/qa-probes-11.mjs --only sg` (30-placement
burst still 8 placed, 22 refused; plus a 200-message protocol flood → exactly one `chat_mute` sanction). Real UI
with the server's strike count read through the admin moderation route: `npm run e2e:drag` (a 16 Line, a 16-cell
Area with refusals, Undo of 13), `npm run e2e:roomdrag`, `npm run e2e:helpers2` — **zero strikes** in each.

**Dependencies / conflicts.** None in code. Shares `scripts/qa-probes-11.mjs` with nobody (WB uses
`scripts/qa-phone-11.mjs`). `server/src/building/index.ts` is shared with nobody in this slate (AL listens through
`building.onChange` instead of editing it).

**Out of scope.** A build-ban sanction for floods (moderators already have it), changing the `build` bucket.

---

### GB. The garden at a glance: a bed map in the garden panels

**Value (new player, on a phone).** When I open the seed box or any plot, the panel shows a small 2 × 3 map of the
six beds in the order I see them from the path: each cell says empty, seed, sprout, bud or flower in the packet's
colour, marks **my** plant, and marks the plants I have **already watered today**. So I can tell at a glance which bed
needs me, even when my own character stands in front of the plant (a back-row plot) or House 4's roof hides five beds
at one camera turn. Tapping a cell opens that plot if I can reach it from where I stand, or walks me there.

**Champion: new player.** The garden's loop ("plant now, someone else waters later") lives or dies on noticing what
needs water. Cycle 11 QA measured the two places where the world itself hides that: a walker at plot 3 covers plot 3's
seed from the default camera, and at camera turn 2 five of six beds are under the roof (backlog: "The garden's back
row and House 4's roof"). Moving the walk end needs `client/src/player/navigation.ts` (never touched); fading the roof
touches the cutaway every building shares (R7). A panel map fixes the reading problem without either.

**Objection: world/art director.** "A diagram in a sheet is the opposite of a world you look at; players should see
the plants." **Answer adopted:** the map is small (one row of text height per bed row), lives only inside the two
garden sheets that already exist, and shows nothing the player's own `S2C.garden` does not already carry. The world
look is unchanged; the roof stays (R7).

**Scope (files likely touched).** `client/src/activities/GardenPanel.tsx` (a `BedMap` component in both sheets),
`client/src/activities/garden.css`, `client/src/net/garden.ts` (a pure `bedMapCells(plots, perspective)` helper:
order and words; read the store only), new `client/test/bedMap.test.ts`, `scripts/e2e-gardenlook.mjs` (see
verification), `docs/screenshots/gardenlook/` (new shots), README "The Seed House garden". Calls (does not edit)
`walkToInteract` / `withinUseRange` from `client/src/player/navigation.ts` and the existing interact request for a
plot in reach (no new message). **Not touched:** server, shared, `client/src/world/*`, `client/src/player/*`.

**Abuse cases.** None new: no message is added (an in-reach tap sends the existing interact, under its existing
`interact` bucket; the server still checks reach). The map shows only `mine` / `wateredByMe` flags the server sends to
this player alone; nothing about anyone else (no names, no counts of waterers).

**Phone rules.** DOM only; nothing in the canvas. The map fits a 390 px sheet in its peek height and never pushes the
plot's action button below the fold (checked with `elementFromPoint` at 390×844 and 844×390).

**Size.** S, about 1.5 builder-days.

**Risks.** The cell order must match what the player sees: "from the path" is one fixed order (front row nearest the
seed box), stated in the map's caption, not rotated with the camera (rotation would make the map disagree with
itself between two players describing it). A tap on a back-row cell walks to the station like a world tap does, so
the walker still ends at the front-row edge (the map then shows the plant; the panel opens).

**Verification.** Unit: cell order, words per stage, `mine` / `wateredByMe` marks, an out-of-service plot shown as
resting. `npm run e2e:gardenlook` (port 2762) twice: its check 6 (back row, today a report) gains an assertion that the
open plot panel's map shows the hidden plot's stage, and **a new check 7**: B on Pixel 7 opens the seed box, the map
lists A's seed in plot 1 with no "yours" mark on B's page and "yours" on A's, B waters plot 1 and the cell shows
"watered today" on B only; a map tap on an out-of-reach plot walks B there and opens it; zero console errors. (If the
vetter prefers suites at ≤ 5 checks, the same four steps become `e2e:gardenmap` on port 2771; Q4.)

**Dependencies / conflicts.** None in code. Shares `scripts/e2e-gardenlook.mjs` with nobody in the slate.
`scripts/e2e-all.mjs` / `scripts/lib/suiteMap.mjs` only if it becomes its own suite.

**Out of scope.** Roof fade or cutaway at the garden (R7 stands), moving the walk end (player code), new stages,
plot ownership, a map in the world.

---

### PL. Phone arrival, part two: landscape hint off the character, one corner at a time, an honest waiting screen

**Value (new player).** On a landscape phone, my first-visit hint and the "On the island today" card no longer stand
over my own character in the middle of the screen; they sit at the top-left, well left of where I stand, as they
already do in portrait. If the readings prompt ever comes due while that card is up, it waits its turn instead of
drawing over it. And if I open the game for the first time from a school or café network where 30 others just did,
the screen says "Lots of people are arriving from your network — you'll be in shortly" instead of "Finding your way
back…", which reads like an error to someone who has never been here.

**Champion: new player.** These are PO's three known limits, each confirmed by cycle 11 QA (`qa-phone-11 PO-a` at
844×390: the centre hit is the hint; the readings prompt forced due at 1.5 s draws over the card; the JB probe's
waiting pages show "Finding your way back…"). The owner plays on a phone; the first ten seconds are what a newcomer
judges.

**Objection: engineer.** "The landscape top band is where the toast stack and the chat peek live; and `promptSlot`
is shared with the place-name banner, which now waits while any prompt wants the slot — adding the card there would
hold the banner back for 16 s on every first visit." **Answer adopted:** the readings prompt waits on a local
"hint showing" flag (as it already waits for the chat peek, `client/src/ui/PerfPrompt.tsx` l.241), not on a new `PromptId`, so the
banner's rule is untouched; in landscape the card takes the slot `PerfPrompt` already uses there (top-left, ending
left of the centre column, l.182-200), and the toast stack moves as it does in portrait (`client/src/ui/ui.css`).

**Scope (files likely touched).** `client/src/ui/today.css` (the landscape block), `client/src/ui/ui.css` (toasts
under the card in landscape, as in portrait), `client/src/ui/Hud.tsx` (expose "hint showing" to the store it already
uses), `client/src/ui/PerfPrompt.tsx` (wait while it shows), `client/src/App.tsx` (`Loading`: the busy text when the
connection detail is `busy` and no session was resumed), `client/test/arrival.test.ts` (new cases),
`scripts/e2e-overlays.mjs` (check 2 extended to 844×390; check 1's prompt order includes the readings prompt with the
card up), `docs/screenshots/overlays/` (landscape after-shots), README "Arriving" and Not verified. **Not touched:**
`client/src/net/connection.ts` (it already sets `busy`), `client/src/ui/promptSlot.ts` rules, server, shared.

**Abuse cases.** None (DOM and text).

**Phone rules.** DOM only; `elementFromPoint` at 390×844 and 844×390 against the character's projected box, its name
tag, the joystick, action, jump and camera buttons, toasts, top bar and bottom nav.

**Size.** S, about 1.25 builder-days.

**Risks.** Expected rectangles in `e2e:overlays`, `e2e:arrival` and `scripts/qa-phone-11.mjs` change (re-pinned with the
reason in a comment, named in the brief); the waiting text must not appear for a returning player's ordinary
reconnect (it shows only when the page has no resumed profile and the detail is `busy`).

**Verification.** `npm run e2e:overlays` (port 2763) twice, 5/5, with check 2 now asserting the card clears the
character at 844×390 too; `npm run e2e:arrival`, `npm run e2e:phone` once each; `node scripts/qa-phone-11.mjs --only po`
(landscape centre hit is the ground; prompt forced due at 1.5 s waits until "Got it"); `QA_PROBE_PORT=2766 node
scripts/qa-probes-11.mjs --only jb` shot shows the new waiting text; unit tests for the text rule.

**Dependencies / conflicts.** None in code. `scripts/qa-phone-11.mjs` is also edited by `cycle11-sg2` and WB: PL only
reads it (no edit) unless an expected rect changes, then it merges after `cycle11-sg2`.

**Out of scope.** The 105 s itself (see "Parked ideas"), the onboarding flow, desktop layout.

---

### AL. The island almanac, winter first (+ the admin compile duplicate)

**Value (community lead, and every player in a quiet winter).** The Gazette gains an **Almanac** tab: the last
fortnight as a row of days, each with its weather in small icons, the hours of snow (and from March, of rain), the
deepest snow cover, and how many snowmen residents built that day (a count, never a name). It notes the first snow of
the winter, and an hour the island's keeper forced (for a screenshot or a test) is shown as "set by the keeper", never
as weather. Once a week the Gazette prints one honest line from it: "It snowed for 14 hours this week, mostly on
Thursday night; five snowmen went up." In a winter when few people are online at once, it is news that is true.

**Champion: community/moderation lead.** Weather is a pure function of time (`weatherAt`, `snowCoverAt`,
`wetnessAt`), so the past is recomputed, not stored; the only stored things are when the weather was forced and how
many snowmen went up. It has been parked three cycles; deep winter runs to 15 February, so a winter almanac shipped
with the next deploy still has weeks of snow to tell.

**Objection: engineer.** Two holes in "its record is honest from MQ's override log": (1) `logEnvOverrideAtBoot`
writes nothing on a boot **without** env forces, so an env force's window has no recorded end (the next clean boot is
invisible); (2) on a world where nothing was ever forced the log is empty, so it has no start either. And the cycle 11
condition was "after cycles 09-10 are deployed". **Answers adopted:** AL keeps its own two `world_kv` rows and does not
change MQ's log: `almanac:since` (the first boot of a server with AL; days before it are never shown) and
`almanac:boots` (the last 60 boot times, timestamps only), so every env-forced window ends at the next boot and every
admin window at the next admin entry. With `almanac:since` the almanac is honest **from the day it is deployed**
whatever was deployed before, which is why the committee asks the vetter to lift the deploy condition (Q1).

**Scope (files likely touched).** new `server/src/weather/almanac.ts` (days from the model, minus forced windows from
`server/src/weather/overrideLog.ts` `readOverrides` and `almanac:boots`; pure core plus a small service), `server/src/services.ts`
(create it after weather, write the boot marker, subscribe to `building.onChange` to count added `snowman` pieces into
`almanac:snowmen` = `{ day: count }` capped at 30 days — a melt is a removal and is not counted), `server/src/http/api.ts`
(`GET API.almanac`, session required, under the existing `rest` limit), `shared/src/protocol.ts` (append
`API.almanac` and an `AlmanacResponse` type: per day `{ date, snowHours, rainHours, maxCover, snowmen, forcedHours }`,
plus `firstSnow` and `since`; **no protocol version change**: REST only), `server/src/gazette/{index,templates}.ts`
(one `weather_week` article from the almanac, counts only; and **the parked admin compile filler**: an explicit
`POST /api/admin/gazette/compile` for a period that already has an issue returns it, `existing: true`, unless
`replace: true` — cycle 11 decisions section 9 spec), `client/src/ui/panels/GazettePanel.tsx` (a fourth `Segmented`
tab, "Almanac"), `client/src/net/rest.ts` (one call), new `server/test/almanac.test.ts`, `server/test/gazette.test.ts`
(new cases), new `scripts/e2e-almanac.mjs`, `package.json` + `scripts/e2e-all.mjs` + `scripts/lib/suiteMap.mjs` (one
line / entry each), README ("Weather and seasons": the almanac; Not verified), `docs/ARCHITECTURE.md` (one sentence).
**Not touched:** `server/src/weather/overrideLog.ts` (read only), `server/src/building/index.ts`,
`server/src/persistence/*` (only `worldState.getKv` / `setKv`, as the log does).

**Abuse cases.** Read-only for players; one route under the `rest` limit (30, 5/s per address) and a session; the
response is a fortnight of aggregates computed once per hour and cached (no per-request recompute a flood could
drive); no ids, names or addresses anywhere; snowman counts only. Forced hours are marked, never shown as weather.

**Phone rules.** A panel; the four-tab `Segmented` control and the day row fit 390 px (wrapping to two rows of seven
days if needed) and 844×390; nothing in the canvas.

**Size.** M, about 2.5 builder-days (almanac core and markers 1, route, Gazette line and compile fix 0.75, panel 0.5,
suite 0.25).

**Risks.**
- **Model drift.** The almanac is only as true as "the weather is a pure function of time with this seed"; a later
  change to `shared/src/weather.ts` would rewrite the past. Mitigation: the almanac stores each finished day's numbers
  in `almanac:days` (14 entries) the first time it computes them after the day ends, and shows stored days as stored.
- **Weather off** (`WEATHER_ENABLED=0`): the page says the island's weather is switched off, no days shown.
- **Gazette files** are MM's and SD's; no one else edits them this cycle.

**Verification.** Unit (injected clock and seed): a fortnight of days equals `weatherAt` / `snowCoverAt` hour by hour;
an admin force from 10:00 to 12:00 marks those hours forced and leaves them out of snow; an env force at boot ends at
the next boot marker; days before `almanac:since` are absent; snowman additions counted, melts not; the Gazette line's
words for zero, one and many; the compile duplicate returns the existing issue. `npm run e2e:almanac` (port 2770,
weather on, admin token) twice, **five checks**: (1) desktop and Pixel 7 open the Almanac tab: the days listed equal
the server's own computation (`GET API.almanac` read by the test with the page's session); (2) an admin snow force for
2 minutes shows as "set by the keeper" in that hour on both pages; (3) B places a snowman with forced cover (the
existing seasonal gate) and today's snowman count is 1 on both pages, with no name in any frame or response; (4) 390×844
and 844×390 layout: no control covered, the day row readable; (5) zero console errors; `/api/almanac` 401 without a
session and rate-limited like every `rest` route. `QA_PROBE_PORT=2766 node scripts/qa-probes-10.mjs --only gz` MM-5
then holds (one issue per period).

**Dependencies / conflicts.** `shared/src/protocol.ts` (append-only: one `API` entry and one type) — `cycle11-sg2`
bumps the protocol version in `shared/src/config.ts`, not here, so no textual conflict; `shared/src/protocol.ts` and
`server/src/services.ts` are always-full paths for the merge gate (every suite runs on AL's merge). No other proposal edits the
Gazette, weather or HTTP files.

**Out of scope.** Rain statistics beyond hours (spring material, later), storing raw weather, a public "who built a
snowman", an almanac before `almanac:since`.

---

### TJ. Suites that hold under `--jobs 2` (homedoor, blank, rain)

**Value (for builders, QA and, indirectly, players).** A full `e2e:all` pass takes about 1h 55m instead of 3h 35m if it
can run two suites at a time, which is what every deploy candidate needs. Cycle 11 QA measured that `--jobs 2` turns
exactly three suites red at load 8-12, each green alone: `homedoor` check 3 ("not on screen": the player card sheet in
the way), `blank` check 10 (the stepped-down notice measured at y = 305 while the page was still laying out), `rain`
1/5 (phone B's layer gate still "no-snow" when check 2 timed out, then the later checks on that state). TJ makes those
three wait on conditions instead of time, so the README can recommend `--jobs 2` for full passes.

**Champion: engineer.** R10 asked for the measurement; QA made it; the recommendation stays "`--jobs 1`" only because
of these three. Each costs about two hours of machine time per deploy candidate, every cycle.

**Objection: community/moderation lead.** "A suite that only fails under load may be telling us something about
players on slow phones." **Answer adopted:** each fix starts with a diagnosis written into the code comment (what was
late, by how much, on which page); a cause in the product (a sheet that never closes, a notice placed wrongly once
layout settles, a rain gate that never opens) stops the builder and is reported, not hidden.

**Scope (files likely touched).** `scripts/e2e-homedoor.mjs` (check 3: close or wait out the player card sheet before
looking for the target, by its own state, not a sleep), `scripts/e2e-blank.mjs` (check 10: measure the notice's rect
after layout is stable — two equal reads 300 ms apart — never a wider bound), `scripts/e2e-rain.mjs` (check 2: wait for
the server's rain payload on B before starting the 8 s clock, and report the gate's reasons over time),
`scripts/lib/phone.mjs` (only if `screenOf` needs to name the covering sheet; an always-full path), README "Testing"
(the `--jobs 2` measurement and recommendation). Optional (0.25, if `scripts/e2e-homedoor.mjs` is open anyway): the backlog's
"signing a guest book through a wall: the refusal was never shown in a browser" as one more assertion inside check 4,
not a new check. **Not touched:** product code.

**Abuse cases.** None (test side).

**Phone rules.** None.

**Size.** S, about 1.5 builder-days (three diagnoses and fixes 1, measured runs 0.5).

**Risks.** Hiding a real defect behind a wait (diagnosis first, above); the measured runs need a heavy partner on the
machine, which competes with other browser-heavy workers (scheduled in a quiet slot).

**Verification.** Each suite five times **paired** with a heavy partner at `--jobs 2` (`node scripts/e2e-all.mjs --only
homedoor,build2 --jobs 2`, `--only blank,roofs --jobs 2`, `--only rain,activities --jobs 2` with the run B forces
`E2E_WEATHER=on SEASON_PHASE_FORCE=deep_winter WEATHER_FORCE=snow:0.8 WEATHER_FORCE_COVER=0.6`), load recorded, all
green; each once alone at `--jobs 1`. The full `--jobs 2` pass is the combined QA's (one pass), which then decides the
README's recommendation.

**Dependencies / conflicts.** Shares `scripts/lib/*` (if touched) with FL; whoever merges second re-runs the other's
suites. Every `scripts/lib/**` change runs every suite at the gate.

**Out of scope.** Making `--jobs 2` the default for merges (the gate's own rule), parallel browsers inside a suite,
any check loosened.

---

### PV. Perf views that compare at phone tier and explain a second state

**Value (for phone players, through the phone rule).** The phone rule (48 programs / 548 calls) is checked only in the
default view; `--tier phone` runs only measure, and two other views already come up in a second state nobody compares:
the Town Square at tier phone 54 / 565 instead of 52 / 686, the garden 48 / 427 instead of 45 / 472. PV makes the phone
and safe tiers compare against a committed reference in the default, Town Square and garden views, and makes a run in
an unexpected state fail with **every** mesh's difference, so a real phone regression in the spawn view or the
garden cannot hide inside "it does that sometimes".

**Champion: engineer.** The Town Square is the spawn view; a 120-call, 150k-triangle swing there at tier phone is
either a measuring fault (sampling before every town chunk is built under CPU load is the committee's hypothesis, not a
fact) or a real state a phone could be in. Either way the baseline should say which.

**Objection: world/art director.** "Another tooling day with nothing players see, while the default view is steady in
22 runs." **Answer adopted:** PV is capped at 1.25 days, scripts only; if the diagnosis shows the second state is a
real client state (a chunk not built, a program variant compiled late), it stops and reports a product row instead
of fixing it.

**Scope (files likely touched).** `scripts/perf-baseline.mjs` (tier runs may compare: `--tier phone|safe` with
`--compare-tiers` against new `docs/perf/baseline-tiers.json`, views default, town_square, garden; before sampling, wait
until the page reports its world settled — every chunk built, the season look applied — through `snapshot()` fields
where they exist, else the run says it could not tell (Q8); `breakdown?.(Infinity)` for the full mesh list (today 40, l.470;
`client/src/world/World.tsx`'s own default 15 is not edited); a state diff by mesh name, visibility and program set), new
`docs/perf/baseline-tiers.json`, README "Rendering cost" (the tier reference). **Not touched:** client code (a missing
readiness field is reported, not added; Q8), `docs/perf/baseline.json`.

**Abuse cases.** None.

**Phone rules.** The point of it.

**Size.** S, about 1.25 builder-days.

**Risks.** A tier reference that is itself in the second state (written only from three identical runs); CPU contention
needed to reproduce (four `yes > /dev/null` burners, as QA did) competes with other workers (quiet slot).

**Verification.** `node scripts/perf-baseline.mjs --tier phone --phase deep_winter --compare-tiers` ten times, five of
them with four CPU burners: every run either matches the tier reference in all three views or fails with "a different
state" and the full mesh diff; the cause written in the README (or a product backlog row). `npm run perf:baseline`
(default) still matches `docs/perf/baseline.json`.

**Dependencies / conflicts.** None. `scripts/perf-baseline.mjs` is edited by nobody else in the slate.

**Out of scope.** Adaptive quality, real-device numbers, changing what the default reference compares.

---

### FL. The two open flakes: acceptance 6 (rune_2), leftovers 4 and 5

**Value (for every merge).** The smoke set every merge runs (`acceptance`, `phone`, `update`, `seats`) contains one
check that fails about one run in four for a test reason: acceptance check 6, "no free ground to walk toward rune_2".
A red smoke set stops a merge and costs a re-run (4-10 minutes each). FL fixes it, and takes the two `leftovers`
recurrences QA recorded after ST's fix (check 4 once in 5 at load 5-9 with a saved look wearing an afro; check 5, the
House 4 pocket, once in 20).

**Champion: engineer.** Acceptance is in the smoke set of **every** merge since R4; a 25 % flake there makes the
gate's red meaningless. Acceptance check 6 still uses its own ground search (`scripts/e2e-acceptance.mjs` l.235-258, a cone of
taps at up to 1.75 rad), not the roof-aware shared hop that TS made explain itself.

**Objection: new player.** "Two days a cycle on flakes is two days not on the game." **Answer adopted:** one day,
diagnosis first; leftovers 4 is re-diagnosed only if it recurs in FL's own runs (the backlog row for ST's fix stays
built; this is the residual QA left open).

**Scope (files likely touched).** `scripts/e2e-acceptance.mjs` (check 6: walk with `scripts/lib/browser.mjs`
`hopToward` — read, not edited — or a camera turn when the cone finds no ground; the failing run's shot and position
logged), `scripts/e2e-leftovers.mjs` (check 4: a drafted look that cannot hide the sampled band — no hair style that
covers it; check 5: wait for the pocket walk's route by state), README "Testing". **Not touched:** `scripts/lib/*`
(FL uses helpers as they are; if one must change, that is a TJ-style always-full change, stated), product code.

**Abuse cases.** None.

**Phone rules.** None.

**Size.** S, about 1 builder-day.

**Risks.** Acceptance is long (about 4 minutes) and in the smoke set: a change that slows check 6 slows every merge
(budget: no slower than today's median).

**Verification.** `node scripts/e2e-acceptance.mjs` **ten runs**, at least five at load ≥ 3, all 17/17;
`node scripts/e2e-leftovers.mjs` **ten runs**, at least five at load ≥ 5, all green; README records loads and times.

**Dependencies / conflicts.** Shares nothing with TJ in its own list; if either must edit `scripts/lib/*`, they merge
in order and the second re-runs the first's suites.

**Out of scope.** `e2e-player` timing checks under load (an older row), any wider tolerance without a measurement.

---

### WB. Winter beds that read as winter: a frost look behind a switch (default unchanged)

**Value (world/art director, for the owner's eye).** Cycle 11 QA's screenshot review: the Town Square's deep-winter
beds read on a phone "as dark soil with brown seed heads on green sprigs, close to dead flowers rather than mulch",
and the cart's red berries on green "read like summer roses". WB adds a second winter look the owner can choose: beds
of frosted straw and pale bare stems, boxes and the cart in dark holly green with only a few deep-red berries (none
after Twelfth Night if the owner prefers). **Today's look stays the default**; the owner can compare both on the live
site, on his own phone, by adding `?winterBeds=frost` to the address, and keep whichever reads better with one
constant.

**Champion: world/art director.** The spawn view is what every player sees until 15 February; TQ shipped a first-pass
palette "for the owner's eye" and QA found it reads as dead flowers. A choice that needs no redeploy to judge is the
cheapest way to get the owner's real-device verdict, which is the only verdict that counts (R3 of cycle 10 and D2).

**Objection: engineer.** "A URL switch is a look players can stumble into, and every look is another hash to pin;
`client/src/world/bloomLook.ts` is shared with SG's pieces, and `cycle11-sg2` is changing the piece meshes for the window's own box."
**Answer adopted:** the query only selects between two committed palettes for this page (nothing stored, nothing sent);
default hashes stay pinned by the existing `townBlooms` / `bloomPieces` tests untouched; WB merges after `cycle11-sg2`
and appends to `client/src/world/bloomLook.ts` only.

**Scope (files likely touched).** `client/src/world/bloomLook.ts` (append: `WinterBeds = 'mulch' | 'frost'`,
`WINTER_BEDS = 'mulch'`, a `frost` variant of the `bare` palette, `bloomPalette(stage, winter?)` with an optional last
parameter), `client/src/world/seasonLook.ts` (pass the choice at the existing `bloomPalette` call, l.872),
`client/src/build/bloomPieces.ts` (the same at l.61, so pieces and town agree), the query parsed by a pure function in
`client/src/world/bloomLook.ts` (in the style of `client/src/game/gfxProfile.ts`'s `URLSearchParams` read, which is not edited) and
read once at boot in `client/src/world/seasonLook.ts`, new cases in `client/test/bloomLook.test.ts`, `client/test/townBlooms.test.ts` and
`client/test/bloomPieces.test.ts` (new cases only), `scripts/qa-phone-11.mjs` (`--only town` takes the query for a
side-by-side), new shots in `docs/screenshots/townseasons/`, README "The town through the seasons" (the switch and the
query). **Not touched:** geometry, `client/src/world/geom.ts`, `client/src/world/arch/kit.ts`, any shader, `TOWN_BLOOMS`.

**Abuse cases.** None (client look, per page, never sent).

**Phone rules.** Colour values only, through the existing recolour (zero programs, zero calls; R1 of cycle 11); the
query never changes the first frame (looks apply after the first weather payload, as today).

**Size.** S, about 1 builder-day.

**Risks.** Taste (the owner decides; both looks shot side by side at noon, desktop and Pixel 7, with and without snow
cover); the switch drifting from SG's pieces (one function, both callers, a test that a frost town and frost pieces use
the same table).

**Verification.** Unit: default palette and every default hash unchanged (the existing pins pass untouched); `frost`
changes only tagged `bare` ranges; `?winterBeds=frost` parsed, junk ignored. `npm run e2e:townseasons` and `npm run
e2e:springgarden` twice each, unchanged and green. `node scripts/qa-phone-11.mjs --only town` with and without the
query: one WebGL context, programs and calls equal, shots for the owner.

**Dependencies / conflicts.** **After `cycle11-sg2` merges** (it edits `scripts/qa-phone-11.mjs` and is likely to edit
`client/src/build/bloomPieces.ts` / `client/src/build/meshes.ts` for the window's own box). Shares nothing with the other candidates.

**Out of scope.** Changing the default (the owner's), new flower geometry, snow on the cart, the late-winter or spring
palettes.

---

## Ranking and the argument

The committee ranked by: **does it protect the first real players** (cycles 09-11 meet strangers at once on the next
deploys), **does it fix something players see this winter or this spring**, **does it make every later cycle
cheaper**; new content after those.

1. **BM (4-1).** The only open abuse finding; R13 already says it should be so; under a day. *Dissent (regular
   builder):* only with the zero-strike proof on the real drag, room and helper flows, which the brief makes acceptance.
2. **GB (unanimous).** The garden's loop depends on reading which bed needs water; spring packets come on 1 March.
3. **PL (4-1).** Three known limits a newcomer meets in the first seconds. *Dissent (engineer):* "cosmetic"; the
   majority: landscape is how phones are held to play.
4. **AL (3-2).** The one new feature; honest winter news. *Dissent (engineer and new player):* "a second Gazette tab";
   the engineer's holes are answered by the markers. Ranked below the three above because nothing is lost if it slips a
   cycle, except some snow.
5. **TJ (3-2).** Two hours off every deploy candidate's pass. *Dissent (community lead):* the diagnosis-first rule is
   the condition of the vote.
6. **PV (3-2).** *Dissent (world/art director):* tooling; capped at 1.25.
7. **FL.** The smoke set must be trustworthy; small.
8. **WB.** A taste option, not a fix; worth a day because the owner can judge it on the live site with no redeploy, and
   only until 15 February this winter.

## Recommended slate (about 10.75 builder-days)

| Merge order | Code | Size | Can start | Browser-heavy | Why this order |
|---|---|---|---|---|---|
| 1 | **BM** | 0.75 | now | light (three existing suites, protocol probe) | Server only; shares nothing. |
| 2 | **FL** | 1 | now | yes (20 runs) | Steadies the smoke set before the others' gates. |
| 3 | **TJ** | 1.5 | now | yes (paired `--jobs 2` runs, quiet slot) | After FL if either touched `scripts/lib`. |
| 4 | **PL** | 1.25 | now | light | Client UI only. |
| 5 | **GB** | 1.5 | now | light | Client UI only. |
| 6 | **PV** | 1.25 | now | yes (burner runs, quiet slot) | Scripts only. |
| 7 | **AL** | 2.5 | now | light | Always-full paths: its merge runs every suite; last but one so the full run happens once. |
| 8 | **WB** | 1 | after `cycle11-sg2` merges | light (shots) | Shares `client/src/build/bloomPieces.ts` / `scripts/qa-phone-11.mjs` with `cycle11-sg2`. |

**Waves (4 CPUs, at most 2-3 browser-heavy workers at once).** Wave 1 (day 0): BM, FL, PL, GB, AL (code and unit
tests), with FL the only browser-heavy one; `cycle11-sg2` finishing. Wave 2 (about day 1.5): TJ and PV, one at a time
in quiet slots (each needs a loaded machine of its own making), AL and GB suites, WB on the merged `cycle11-sg2`.
Combined QA after AL merges: full `e2e:all` at `--jobs 1` and one at `--jobs 2` (TJ's recommendation), perf tier
compare (PV), probes for BM and AL.

**No interface commit.** **No migration.** **No new client message** (AL adds one REST route under the `rest` limit).
**New `world_kv` keys:** `almanac:since`, `almanac:boots`, `almanac:snowmen`, `almanac:days` (AL).

**Shared files in the slate, and who goes second.**

| File | Candidates | Rule |
|---|---|---|
| `scripts/e2e-all.mjs`, `scripts/lib/suiteMap.mjs`, `package.json` | AL (one line / entry), GB only if it becomes its own suite | one line each, port order. |
| `scripts/lib/*` | TJ, FL (only if needed) | always-full; second re-runs the first's suites. |
| `scripts/qa-phone-11.mjs` | WB (and PL only for re-pinned rects); `cycle11-sg2` | after `cycle11-sg2`. |
| `scripts/qa-probes-11.mjs` | BM | — |
| `client/src/world/bloomLook.ts`, `client/src/world/seasonLook.ts`, `client/src/build/bloomPieces.ts` | WB; `cycle11-sg2` likely | after `cycle11-sg2`; append only. |
| `client/src/ui/{today,ui}.css`, `client/src/ui/Hud.tsx`, `client/src/ui/PerfPrompt.tsx`, `client/src/App.tsx` | PL | — |
| `client/src/activities/{GardenPanel.tsx,garden.css}`, `client/src/net/garden.ts`, `scripts/e2e-gardenlook.mjs` | GB | — |
| `server/src/building/index.ts` | BM | AL listens via `onChange`, no edit. |
| `server/src/{services.ts,http/api.ts,gazette/*}`, new `server/src/weather/almanac.ts`, `shared/src/protocol.ts`, `client/src/ui/panels/GazettePanel.tsx` | AL | `shared/src/protocol.ts` append-only. |
| `scripts/e2e-{homedoor,blank,rain}.mjs` | TJ | — |
| `scripts/e2e-{acceptance,leftovers}.mjs` | FL | — |
| `scripts/perf-baseline.mjs`, new `docs/perf/baseline-tiers.json` | PV | — |
| README, `docs/ARCHITECTURE.md`, backlog | all | own paragraphs; keep both sides. |

**Never touched by the slate:** `server/src/rooms/*`, `server/src/persistence/*`, `server/src/moderation/*` (called
only), `shared/src/{collision,levels,jump,config}.ts`, `shared/src/world/*`, `shared/src/building/*`, every movement
fixture, `client/src/player/*` (called only, by GB), `client/src/world/{geom,World}.ts(x)`, `fly.toml`, `Dockerfile`.

## Parked ideas (with reasons)

- **SI** House 4's interior (SD stage 2): **not proposed**. Opening House 4 widens a door collider and changes both
  level-0 movement fixtures; the standing rules forbid a worker to edit them, so it cannot be built without an owner or
  orchestrator ruling, and stage 1 has still had no real player (cycle 11 D1, R11). The cycle 11 starting proposal for
  the ruling stands ("a widened door: every direct change within 1.5 m of the removed collider span"). Reconsider a few
  weeks after the cycle 10 deploy.
- **Brand-new identities from one shared address (~105 s for 30).** The wait is the `auth` bucket (10 new guests, then
  one every 5 s), the anti-sybil limit on making profiles; JR-2's page keeps trying for 180 s, so all 30 get in.
  Raising the refill trades guest-farming resistance for a case nobody has reported. Park until a real report after a
  deploy; PL fixes only what the screen says while waiting. If it comes: `auth.refillPerSecond` 0.2 → 0.5 is one
  config line, a vetter / owner call.
- **Fading House 4's roof at the garden / moving the back-row walk end:** R7 (cutaway shared by every building) and
  `client/src/player/*`; GB answers the reading problem instead.
- **HI** Hello, newcomer and **KS** Keepsakes: still wait for real use (no deploy yet).
- **RP** Repaint a placed piece: SG is merged, so the cycle 11 hold is gone; but a repaint changes a stored piece's
  variant, and the building store has no update-variant method today, so it would need `server/src/persistence/*`
  (never touched) or a remove-and-place that breaks dependents. Re-propose with a persistence ruling.
- **SF** Snowball fights: November 2027 (cycle 09 R3).
- **Adaptive quality, the rain-on-phones rule:** need live phone readings, which need a deploy.
- **Faster headless renderer:** needs `libegl` packages from the environment's owner.
- **Considered and rejected:** a build-ban sanction for build floods (moderators have it; BM keeps one automatic
  response for every flood), a "your plot" in-world marker over the roof line (a new mesh above the roofs on phones),
  changing the default winter palette without the owner (taste is his, D2), making `--jobs 2` the merge default inside TJ
  (the full-pass measurement decides it, R10).

## Calendar (today is Sunday 6 December 2026)

A cycle takes about a week: cycle 12 can merge around 13-15 December and pass its combined QA before the holidays.

- **20 December.** The owner's recommended latest date to deploy the **cycle 10 tree (`9b85599`)** so the cycle 09
  take-down note is live before 7 January (cycle 11 D3). Nothing in cycle 12 has to be live by then, and nothing in it
  blocks that deploy. Cycle 11 itself waits for `cycle11-sg2` (the protocol bump that makes open tabs reload) and its
  re-check; holidays make a deploy between 24 December and 2 January unlikely, so the committee plans no date-bound
  work for that week.
- **7 January.** The festive period has ended (holiday pieces stop being placeable on 6 January; the Town Square
  decorations go); the take-down note shows. From here the town's deep-winter red berries (TQ) risk reading as left-over
  Christmas: **WB**'s frost look (few or no berries) is ready for the owner to compare on his phone, if cycle 11 is live.
- **15 February.** `deep_winter` ends, `late_winter` begins (snowdrops in the town, the pieces and the meadow). **WB**
  matters only until this date this winter, and **AL**'s snow days are deep-winter material: both are worth having live
  with the cycle 11/12 deploy by early February (cycle 11's own target is 8 February). The owner's counts-only summary
  (cycle 10 R4) is due by 16 February; with AL live, its snow and snowman counts are public in the game.
- **1 March.** `early_spring`: the garden's spring packets, rain on the land, AL's rain hours. **GB** (the bed map) and
  **BM** should be live before the garden has its first real spring of players. `e2e:townseasons`, `e2e:springgarden`,
  `e2e:seedhouse` (and AL's suite) run at 2027-02-15 and 2027-03-01 in the combined QA's calendar runs, as in cycle 11.

## Questions for the vetter

1. **AL's deploy condition.** Cycle 11 R11 / section 9 parked AL "to cycle 12, after cycles 09-10 are deployed",
   because its record was to start at MQ's override log. AL now keeps its own `almanac:since` and `almanac:boots` markers,
   so its record is honest from its own first boot whatever is deployed. *Recommended:* lift the condition; AL builds now
   and ships with the next deploy that includes it.
2. **AL's storage and route.** Four new `world_kv` keys (`almanac:since`, `almanac:boots` capped at 60, `almanac:snowmen`
   capped at 30 days, `almanac:days` capped at 14), one session-only REST route under the `rest` limit, one append to
   `shared/src/protocol.ts` (no protocol version change). And AL folds the parked admin compile duplicate (cycle 11
   section 9 spec) because it owns `server/src/gazette/index.ts` this cycle. *Recommended:* allow all three.
3. **Order against `cycle11-sg2`.** WB must merge after it (shared `client/src/build/bloomPieces.ts`, `scripts/qa-phone-11.mjs`); does the
   orchestrator want `cycle11-sg2` merged and re-QA'd **before** any cycle 12 merge, so the cycle 11 deploy candidate is
   `cycle11-sg2`'s merge and cycle 12 stays a separate deploy? *Recommended:* yes; deploy cycles one at a time.
4. **GB's suite.** Extend `e2e:gardenlook` (already six checks: its check 6 becomes an assertion and a check 7 is added)
   or a new `e2e:gardenmap` (port 2771, four checks, one more suite in every full pass)? And may GB **call**
   `walkToInteract` / `withinUseRange` from `client/src/player/navigation.ts` (read and import, no edit)?
   *Recommended:* extend; calling is allowed, editing is not.
5. **WB's live preview query.** `?winterBeds=frost` lets any visitor choose the alternative winter palette for their own
   page (nothing stored or sent; default unchanged). Allowed on production, or dev-only (then the owner judges from
   screenshots only)? *Recommended:* allowed; the owner's real-device verdict is the point, and `WINTER_BEDS` stays
   `'mulch'` until he says otherwise.
6. **BM's thresholds.** One strike per 4 build refusals (so 32 refused build messages in 60 s before the existing 8-strike
   chat mute), with acceptance "zero strikes" on `e2e:drag`, `e2e:roomdrag` and `e2e:helpers2`. Is a **chat** mute the
   right answer to a **build** flood (it is what every other flood gets), and are 4 and 32 the right numbers?
   *Recommended:* yes, with the constant in `server/src/building/index.ts` so a later cycle can tune it without
   touching `shared/src/config.ts`.
7. **`scripts/lib/*` for TJ and FL.** Both are allowed to touch `scripts/lib/{phone,browser}.mjs` only if a helper must
   change (an always-full path for the gate). *Recommended:* allowed, stated in the report, the second to merge re-runs
   the first's suites. And should the README's full-pass recommendation move to `--jobs 2` if the combined QA's pass is
   green after TJ? *Recommended:* yes, as R10 intended; merges stay on `--affected` at `--jobs 1` until then.
8. **PV's tier reference.** A second committed reference (new `docs/perf/baseline-tiers.json`: default, town_square and
   garden at phone and safe) and `--tier` runs that compare instead of measuring only. If the readiness signal PV needs is
   not in `snapshot()` today, may PV add one debug field in the client (`client/src/net/debug.ts` registration style,
   no player-visible change), or must it stop and report? *Recommended:* add one field, debug section only.
9. **SI stays out.** It needs a movement-fixture ruling the standing rules keep from workers; the committee recommends
   asking the owner for it only after the cycle 10 deploy has had a few weeks of garden use. Confirm it is not cycle 12.
10. **Brand-new guests behind one address.** Park the 105 s (no change to the `auth` bucket) until a real report;
    PL changes only the waiting text. Confirm.
11. **Leftovers check 4.** Its backlog row is marked built (ST's fix); FL re-diagnoses it only if it recurs in FL's ten
    runs. Is that acceptable as "not a duplicate of built work"? *Recommended:* yes; QA recorded the recurrence as open.
