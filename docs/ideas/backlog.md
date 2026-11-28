# Ideas backlog

Running list of every idea from the ideas loop (see [README.md](README.md)).
Status: proposed / approved / deferred / built / rejected / parked.

| Idea | Type | Cycle proposed | Status | Note |
|---|---|---|---|---|
| Your house, your home (mailbox, guest book, map pin) | new feature | 01 | built | Split in cycle 02. "Make this my home" (+ opt-in map pin) approved as cycle 02 Brief H, migration #6. Mailbox → letters row, guest book → home guest book row. Cycle 02 Brief H verified (homes, migration #6, opt-in pins). |
| Stairs and walkable upper floors | update | 01 | deferred | Cycle 03, after Brief P's frame meter; flag, level-0 equivalence test, Unstuck. D6/stairs share the movement-path rule. Cycle 03 vetting: engine stage moved to cycle 05 (conflicts with helpers on building.ts), walking stage cycle 06. |
| Built interiors you can read (clean cutaway for built houses) | update | 01 | built | Cycle 01 Brief A (cycle 1 combined QA pending). |
| A phone that shows the world (compact dock, peek sheets) | update | 01 | built | Cycle 01 Brief B (cycle 1 combined QA pending). |
| Frame budget and adaptive quality | performance | 01 | built | Cycle 02 Brief P: production-safe frame meter, chunked build instancing, dev-client baseline. Adaptive quality still waits for real-device numbers. Cycle 02 Brief P verified (meter, 48 m chunks); adaptive quality still parked. |
| Per-pass culling for the build shadow pass (wide views pay one call per group per cell) | performance | 02 | built | From cycle 02 Brief P: the 48 m cells' extra calls are mostly in the shadow pass, whose box is larger than the view. Cycle 03 Brief S (gate on build shadow-pass calls). Built in cycle 03 (combined QA pending): about −12 % default, −8 % Town Square, −37 % corner; the −30 % / −20 % gate was withdrawn (the shadow pass already drew about the groups the camera draws). |
| Finer-grained build culling (per-instance or smaller cells for large groups) — whole-group shadow culling tops out at ~−12% | performance | 03 | proposed | From cycle 03 Brief S: shadow-pass groups ≈ solid groups the main camera draws (default 98 vs 97, Town Square 122 vs 122), so culling whole 48 m groups cannot go further; the cost is groups whose sphere meets the view. |
| Faster headless renderer for the suites (Mesa llvmpipe via EGL instead of SwiftShader) | maintenance | 03 | proposed | From the cycle 03 test-speed work: SwiftShader rasterises on one thread per browser ("swsf-queue" at 100% while the other cores idle). Mesa gallium (llvmpipe) is installed here but `libEGL` / `libegl-mesa0` are not, so Chromium cannot use it; needs a system package in the environment, then `--use-angle=gl-egl` measured against `?gfx=test`. |
| Suite waits: the remaining fixed settle sleeps, perf-baseline's reconnect-grace wait | maintenance | 03 | proposed | Left deliberately in the test-speed work: the fixed sleeps in `e2e:all` suites add up to well under a minute per pass (mostly 1.2-1.8 s after `setViewportSize` before layout rects are measured; a condition wait there could measure mid-transition). `perf:baseline` (opt-in) waits `reconnectGraceSeconds + 3` = 23 s; a documented test-only `RECONNECT_GRACE_SECONDS` env on the server would cut it. `e2e-player` / `e2e-ui` (opt-in) still launch Chromium themselves, without `scripts/lib/gfx.mjs`. |
| Distance LOD for roofs / trees | performance | 01 | rejected | Orthographic camera: distance does not change on-screen size, so LOD would pop or save nothing. |
| The Workshop makes new pieces | new feature | 01 | deferred | Cycle 02 reshaped to colour unlocks (#8); stage 2 after the outdoor projects. |
| More Workshop projects with outdoor outcomes (no new pieces) | update | 01 | deferred | Cycle 02 #8 stage 1 split out: three outdoor projects, no unlocks; first-tier for cycle 03. |
| One roof for L, T and U houses (+ richer hip roofs) | update | 01 | deferred | Stage 1 (hip tile courses) approved as cycle 02 Brief R; joined L roofs after it. |
| One harness for the browser suites (+ tap-stall repro) | maintenance | 01 | built | Cycle 01 Brief C (`e2e:all`, `e2e:doors`; cycle 1 combined QA pending). |
| Re-run a single e2e check (`--only <check>`) | maintenance | 01 | rejected | Suites are sequential stories (restart checks depend on earlier state). |
| Garden plots | new feature | 01 | parked | First in line after the deferred items. |
| Shared rain and snow | update | 01 | parked | After the frame budget. |
| Keepers walk home and talk among themselves | update | 01 | parked | After the frame budget. |
| World-wide online count across instances | update | 01 | parked | Small; do as a chore. |
| Fix the phone tap-to-move stall to the Town Hall | maintenance | 01 | built | Cycle 01 QA: a harness fault, not the game. The suites' hop helper closed the panel a hop tap had just opened on the very thing being walked to (the tap walks to its interaction spot, ~1.9 m from the board) and tapped again; and the door leg got half the time budget although a portrait-phone hop is only ~2 m when the way runs across the screen (House 1 → Town Hall ≈ 19 hops). Fixed in `scripts/e2e-activities.mjs` and `scripts/lib/phone.mjs`; `e2e:phone` check 9 back at 1.3 m. Also made tap detection use the pointer events' own timestamps (`client/src/player/input.ts`): a janky frame between down and up could turn a quick tap into a long press. Cycle 02 Brief N may still add the per-route "stops short" field to the door audit. |
| Gifts: hand a curiosity to another player | new feature | 01 | parked | Needs accept/decline. |
| Event listings with "I'll come" | new feature | 01 | parked | After homes. |
| Move tool and repaint a placed piece | update | 01 | parked | Good filler work. |
| Blueprints | new feature | 01 | parked | Grief and art risk. |
| Display curiosities on built shelves | new feature | 01 | parked | Follows homes. |
| First-day postcard checklist | new feature | 01 | parked | Quest-log feel risk. |
| Opt-in friends / where is my friend | new feature | 01 | parked | Privacy design first. |
| Transparent window glass from outside | update | 01 | parked | Next rendering pass. |
| Fishing; music jam with the tin whistle | new feature | 01 | parked | Lower priority. |
| Client bundle size / code splitting | performance | 01 | parked | Measure first. |
| Test against real Postgres | maintenance | 01 | parked | Needs the owner (hosted infrastructure). |
| Migrate legacy roof tiles | maintenance | 01 | parked | After joined roofs. |
| Houses 3-5: claimable, public, or closed | update | 01 | approved | D1 ruled (cycle 02): public houses, one per cycle, never claimable. House 3 = Post House, deferred to cycle 03. |
| A gentle currency / buying pieces | new feature | 01 | parked | D4 ruled (cycle 02): no currency for now; revisit only with trading; never money. |
| Co-building permission | new feature | 01 | deferred | D5 ruled (cycle 02) with an amended support rule (owner never rests on helper pieces); proposal #7, cycle 03/04, migration #7. |
| Doors that close and lock | update | 01 | deferred | D6 ruled (cycle 02): allowed in principle under binding no-trap constraints; proposal #9 after #7. |
| Tap-to-move detours round House 1 (nav grid closes the House 1/House 2 gap) | maintenance | 01 | rejected | Cycle 01 QA: not a bug. With the real collision (radius 0.4) the gap is closed by the two garden fences (`fence_house_1_1`, `fence_house_2_2`) and the house walls: a 3 cm flood fill and a sliding `resolveMovement` walk both fail to get from the south side (-34, 4) to the House 2 door, so the long way round is the true shortest route. The walkable patch at x -34..-33, z 7-8 is a dead-end pocket inside the fence corner (the 0.5 m grid also cuts its diagonal link to the north side, which only matters for a tap inside that pocket). Brief N (cycle 02) can be skipped unless the fences should open. |
| Letters and the Post House (House 3 opens; private letterbox) | new feature | 02 | approved | L; changes world data hash, needs a resolver chain and #1 merged. First in cycle 03, with the D2 amendments. Cycle 03: split into Brief PH (room) and Brief L (letters stage 1) with a fixed interface; stage 2 (home letterbox, player card) cycle 04. |
| Your home's guest book | update | 02 | deferred | Needs #1 merged; cycle 03 with letters. Cycle 03: deferred to cycle 04, merged with letters stage 2 (resolver chain + built-home inside/doorway check, which the proposal missed). |
| Help build my home (helpers) | new feature | 02 | deferred | As written breaks the no-griefing rule (owner could pin a helper's piece); rebuild on amended D5, migration #7. Cycle 04 slot 2 (roadmap confirmed). |
| The Workshop never runs dry (outdoor projects + glaze unlocks) | update | 02 | approved | Stage 1 (outdoor projects) cycle 03; stage 2 (unlocks + profile-age rule with env override) after. Touches `BuildUi.tsx` owned by Brief H this cycle. Cycle 03 Brief W = stage 1 (3 outdoor projects + sawhorse models; fire ring instead of fake benches). Stage 2 (glaze unlocks) cycle 04 after helpers. |
| Doors that close, and a latch for your home | update | 02 | deferred | Proposed mechanism special-cases the move handler and uses render-only geometry for authority; redesign to D6 constraints after #7. |
| Hip roofs with real tile courses | update | 02 | built | Cycle 02 Brief R; new generator in `meshes2.ts`, town kit untouched; moves `e2e:roofs` off port 2634 and into `e2e:all`. Cycle 02 verified. |
| Home map pins (opt-in) | update | 02 | built | D3 ruled; part of Brief H; hidden from players in a block relation with the owner. Cycle 02 verified. |
| Claimable starter cottage | new feature | 02 | rejected | D1: no fair allocation for a scarce house. |
| Adaptive quality step-down | performance | 02 | parked | Needs real-device numbers from Brief P's meter (owner-reserved check). |
| Map: home pin labels collide with district labels | update | 02 | approved | Cycle 02 QA: on the island map (`MapPanel.tsx`) a pinned home's label ("Fern Cottage · Ivy") is drawn under the district labels and overlaps them when the home is near one (seen: Residential District / Town Square on a phone, `docs/screenshots/homes/map-pin-phone.jpg`). Needs label placement (offset or hide-on-collision for pin and district labels), not a CSS tweak. Cycle 03 Brief M. |
| Who may receive a letter (routes) | update | 03 | approved | Committee decision confirmed with amendments: pin as the sender sees it, same-instance co-presence only, one neutral refusal text, no read/delivery/online signals. |
| House 4 opens as the Seed House (garden plots) | new feature | 03 | deferred | Decision confirmed for cycle 05; same footprint/terrain-pad/door-width checks as the Post House. |
| Stand-up snap ("pulled back into the seat") | maintenance | 03 | deferred | Cycle 04 slot 1; reproduce first, close if not reproducible; prefer server-side implicit stand. |
| Small roofs and hip caps | update | 03 | deferred | Cycle 04 only if the QA screenshot sweep names sizes that look wrong. |
| Doors that close, stage 1 (no latch) | update | 03 | deferred | Cycle 05 after the stairs engine (flag + equivalence-test pattern). |
| Joined L roofs | update | 03 | deferred | Cycle 05. |
| Rain, stage 1 | update | 03 | deferred | Cycle 05; same weather in every instance; perf baseline before/after. |
| Post House terrain pad and door width | maintenance | 03 | approved | Found in cycle 03 vetting: enterable buildings re-level terrain 4.4 m past the footprint and a 1.05 m door is too tight for click-to-move; both handled inside Brief PH. |
| Fire ring is hidden behind the Boathouse at the default camera rotation (moved off the road in cycle 03 so nobody walks through the fire); find a visible protected spot or give it a small collider | update | 03 | proposed | Builder W: every other protected off-path waterfront spot failed the walk-line test. |
