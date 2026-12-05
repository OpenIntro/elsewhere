# Cycle 07 — Ideas committee proposals (short update)

Date: 2026-11-29. Read-only pass on the verified cycle 06 tree (`e0c34b6`); nothing was built,
tested or launched. Sources: `backlog.md`, `cycle-06-decisions.md` ("After cycle 06 — in order",
Brief ST "Scope out"), the README "Stairs (stage 2a)" section and its cycle 06 limitations, and the
module layout of `shared/src/building/` (catalog, clearing, foundation, geometry, helperRules,
pieceIndex, protected, roofs, run, seats, stairs, support, validate, walk) and `shared/src/levels.ts`.

## Where we are

Cycle 06 shipped:
- the `building.ts` split, behind a barrel;
- the Cove Meadow entrance: gateposts, lanterns and wildflowers. Their colliders are **off**,
  because turning them on changes 2 of 2,000 moves in the level-0 movement fixture;
- helpers stage 2 (furniture on the owner's floor);
- glaze colours (Workshop project 7);
- better-looking L roofs;
- **stairs stage 2a**: build a flight and climb it.

Soft spots the owner should know about:

**Stairs**
- **Tap-to-move is limited.** Routes cross one flight only.
- **No sitting upstairs.** It is refused with "Sitting upstairs comes later".
- **No helper stairs.** Helpers are refused.
- **Overlay, map and picking are ground-level only.**
- **Storey 1 → 2 is unseen.** That flight has never been seen in a browser.
- **A flight doesn't fit a 4x4 room.** It needs about 5 m of run (the 3 m flight, its 1 m entry,
  and the opening above).

**Other**
- **e2e-player:** about 1 in 3 runs fails under load.
- **A load-sensitive unit test:** the 25 ms bound in the buildable-overlay test.
- **Glaze night screenshots** are still test quality.
- **Meadow coast cosmetics:** a straight foam line at the north join and a dark patch at the south
  tip.
- **Acceptance rune_2:** a one-off failure, never root-caused.

The owner's standing signals: building should be easy, there must be room to grow, and work should
come in small verified steps.

## Candidates

| # | Name | Type | Size | Touches `shared/src/building/*` | Browser |
|---|---|---|---|---|---|
| A | Living upstairs: sit upstairs, tap across flights, a storey-2 flight seen | update (stairs 2b, part 1) | M | `seats.ts` only (function-level) | new `e2e-upstairs.mjs` (port 2698, 4 checks) |
| B | A loft ladder for small rooms | new feature | M | `catalog.ts` (append), `stairs.ts` (new `ladderRule`) | new `e2e-ladder.mjs` (port 2699, 4 checks) |
| C | Pickups and hidden discoveries can't be walled off | maintenance | S | `protected.ts` only | none |
| D | Meadow finish: solid gateposts and lanterns (documented fixture re-record), coast cosmetics | update / maintenance | S-M | none | none (unit + screenshots) |
| E | Steadier tests: e2e-player condition waits, a load-proof overlay test, rune_2 root cause, glaze night shots | maintenance | S | none | existing suites only |
| F | Rotate on an L roof | update | S | `roofs.ts` (params round-trip) | 1 check added to `e2e-roofs.mjs` |
| G | House 4: the Seed House with garden plots (stage 1) | new feature | M | none | new `e2e-seedhouse.mjs` (port 2703, 4 checks) |
| H | Finer build culling | performance | S-M | none (`BuildLayer.tsx`) | none (`perf:baseline`) |

---

### A. Living upstairs (stairs stage 2b, part 1)

**What the player gets.**
- **Sitting upstairs:** sit on a chair, sofa or bed upstairs, and others see you seated at the right
  height. The refusal "Sitting upstairs comes later" goes away.
- **Tap anywhere in the house:** tapping a spot two storeys up (or down) walks you up both flights,
  not just one.
- **A full three-storey house:** a flight from storey 1 to storey 2 is checked in a real browser.

**Why now.** These are the first two items of the stage 2b list. They are the gap between "stairs
exist" and "upstairs is a room you live in". Living upstairs adds room in every house without new
land, which fits "room to grow".

**Areas.**
- `shared/src/building/seats.ts`: a seat's height and exit at its level. The exit must be on the
  same storey's floor, or the seat is unsittable, with its own text.
- Server: the seat interact path checks the seat's level against the player's level. Standing up
  keeps the level.
- Client `player/navigation.ts`: chain per-storey NavGrid paths through the nearest flight on each
  storey (A* over a tiny graph of flights), capped at 3 flights.
- Remote seated pose y.

**Risks.**
- **Stand-up exits upstairs** must never land in a stairwell opening or off a floor edge. Tested at
  every rotation.
- **The seat refs format** (`bp:<id>#n`) is unchanged, so old saves stay valid.

**Dependencies / merge.** Owns `seats.ts` and `navigation.ts`. Shares `shared/src/levels.ts` with B
at function level: A reads it only; B adds `ladderTransition`. Merge after B.

**Acceptance sketch.**
1. Unit:
   - an upstairs seat's position, height and exit are on its storey's floor;
   - an exit over an opening makes the seat unsittable;
   - the multi-flight path is found 0 → 2 and 2 → 0, and is refused beyond 3 flights.
2. Server:
   - sitting upstairs works from the same level and is refused from another level;
   - standing up keeps level 1;
   - removing the floor under a seated player stands them up and helps them down (the existing
     rule).
3. `e2e-upstairs` (desktop A + phone B), twice in a row:
   1. A builds a 3-storey house with two flights (staged through the server path).
   2. B sees A on storey 2.
   3. A taps a storey-2 spot from the ground and arrives via both flights.
   4. A sits on a storey-1 chair and B sees A seated at that height. Zero console errors.

---

### B. A loft ladder for small rooms

**What the player gets.**
- A **Loft ladder** in the Build tab: a 1 m wide wooden ladder against a wall, under a gap in your
  upper floor. Leave out one 2x2 floor tile and the ladder goes under it.
- Walk up to it and press E (or tap it): you climb to the floor above. Do the same at the top to come
  down.
- It fits the 4x4 room that a flight of stairs can't.
- Others see you appear at the top or bottom with a short climb animation.

**Why now.** Stairs need about 5 m of run, so the most common house, the one-drag 4x4 room, can't
have an upper floor you can reach. The owner wants building to be easy. A ladder is the small-house
answer, and it needs no walking-transition engine: the level change is a server-validated
interaction.

**Areas.**
- `shared/src/building/catalog.ts` (append the piece).
- `shared/src/building/stairs.ts`: a new `ladderRule`, alongside `stairsRule`:
  - your own pieces only;
  - against a wall;
  - an opening of at least one missing floor tile directly above;
  - a landing floor of yours beside the opening;
  - never in a doorway's gap or the metre inside it.
- `shared/src/levels.ts`: append `ladderTransition` (bottom spot ↔ top spot).
- Server: the built-piece interact route (`bp:` ids) climbs.
  - It checks range, same level and the top spot being free.
  - It sets the level and position.
  - The existing "helped down" check runs after any removal.
- Client: the `meshes2.ts` ladder mesh, the prompt, and a 0.6 s climb tween.

**Risks.**
- **Trapping.** Covered by:
  - Unstuck, unchanged;
  - removal is never refused because someone is upstairs, and they are helped down (the ST rule,
    reused);
  - a ladder is also a way down, so the "flight down reachable" check must count ladders.
- **Abuse by spamming climbs.** Covered by the interact rate limit.
- **Helpers.** Refused, like stairs.

**Dependencies / merge.** Owns `catalog.ts` (append) and `stairs.ts` (`ladderRule`). It touches the
"helped down" reachability (count ladders), which ST owns, at function level. Merge before A.

**Acceptance sketch.**
1. Unit `ladderRule`: ok in a 4x4 room with one tile missing above; refused without an opening,
   with no landing, in a doorway, or on someone else's pieces.
2. Server:
   - climb up and down, and refused from out of range or another level;
   - removing the ladder with someone upstairs who has no other way down → helped down;
   - "flight down reachable" counts ladders;
   - forged climbs are refused.
3. `e2e-ladder` (desktop A + phone B), twice in a row:
   1. A builds a 4x4 room with an upper floor missing one tile, plus a ladder.
   2. B climbs by tap, and A sees B upstairs.
   3. B climbs down.
   4. A removes the ladder while B is upstairs, and B is helped down with the notice. Zero console
      errors.

---

### C. Pickups and hidden discoveries can't be walled off

**What the player gets.** Nobody can build a ring of walls around a pickup (the apple, the wrench)
or a hidden discovery so that others can't reach it. Builders lose a little land right around those
few spots.

**Why now.** This is a known hole since cycle 04 (#2 on the list): a ring at 2.2 m leaves no
standing spot within their 1.8 / 1.6 m reach. It is small, and it now lives in one module.

**Areas.** `shared/src/building/protected.ts` only. **Measure first:**
- for each pickup and hidden discovery, compute the worst-case ring of legal walls;
- choose the fix: either a margin per kind of `reach + 0.72` (the rule G already uses for other
  kinds), or a ring rule that refuses a solid piece when it would leave no walkable standing spot
  within reach;
- take the larger margin if it costs less than 0.3% of buildable land, else the ring rule.

**Risks.** Moved discoveries or secrets: none move, only the margins change. Relaxing nothing means
no existing piece becomes invalid, and stored pieces are never re-validated.

**Dependencies / merge.** Only `protected.ts`, so it can merge anytime.

**Acceptance sketch.**
1. Unit: for every pickup and hidden discovery, a worst-case ring of legal walls leaves a reachable
   standing spot within its reach (flood fill from the nearest path).
2. Unit: the measured buildable land lost is logged and asserted under 0.3%.
3. `npm test` and typecheck green; `e2e:combined` passes once.

---

### D. Meadow finish: solid gateposts and lanterns, coast cosmetics

**What the player gets.**
- The meadow gateposts and lanterns are solid: you walk round them, not through them.
- The faint straight foam line at the north join and the dark patch at the south tip are gone.

**Why now.** Both are cycle 05/06 leftovers. Collision was held back only because it changes 2 of
2,000 moves in the recorded level-0 fixture. That change is expected and explainable, so it needs a
**documented re-record procedure**, not a waiver.

**Areas.**
- `shared/src/world/meadow.ts`: `MEADOW_DECOR_SOLID` on.
- The level-0 movement fixture is re-recorded with a script that prints every changed move. The
  rule: each changed move must have its start or end within 1.5 m of a meadow decor collider.
  - The procedure is written into the test file's header, for future world changes.
- The `meadow.test.ts` walkability pins are updated to the new counts, with a comment saying why.
- Client: the shore foam and shallow-water shading in `Water.tsx` / `Terrain.tsx` read
  `landDistance` instead of the old coastline.

**Risks.**
- **A re-recorded fixture can hide a real regression.** Answered by the 1.5 m rule (any other
  changed move fails), and by keeping the old fixture's hash in the test for the diff report.

**Dependencies / merge.** None in `building/*`. The fixture file is shared with any brief that
re-records it, which no other candidate does. Merge first.

**Acceptance sketch.**
1. Fixture diff: exactly the moves near the gateposts or lanterns change (expected about 2). The
   diff report goes in the PR.
2. Meadow flood fill still passes. A player can't walk through a gatepost (server positions in a
   unit test).
3. Screenshots of the north join and south tip, before and after, by day and night. No straight
   foam line, no dark patch.

---

### E. Steadier tests

**What gets better.** Fewer false failures, so every future cycle verifies faster.
- **`e2e-player`:** replace the four timing checks that fail under load (sea click 150 ms, remote
  smoothness, joystick release, cottage door) with condition waits plus generous time budgets. Same
  assertions, no wall-clock thresholds below a frame budget.
- **The overlay unit test:** replace its 25 ms bound with an operation count (cells evaluated,
  predicate calls), or with a ratio against a reference loop timed in the same run.
- **rune_2:** reproduce the one-off acceptance failure with a 20-run loop of that check alone, log
  the snapshot at failure, and either fix the cause or record the evidence in the backlog.
- **Glaze night shots:** retake at full quality (`E2E_GFX=full`, dusk via the server's day length
  for the shot run).

**Why now.** Every cycle's QA has spent time re-running these. They are cheap to fix.

**Areas.** Scripts and test files only; no product code unless rune_2 finds a bug (then that is a
separate item).

**Risks.** Weakening a check by accident. The rule: check names and asserted conditions stay the
same; only timing changes.

**Dependencies / merge.** None. Merge anytime.

**Acceptance sketch.**
1. `e2e-player` passes 5 runs in a row at load average ≥ 8 (or under `--jobs 2` alongside another
   suite).
2. The overlay test passes under a CPU burner.
3. rune_2: 20 consecutive runs green, or the root cause filed with evidence.
4. Glaze night shots replaced.

---

### F. Rotate on an L roof

**What the player gets.** Rotate on an L-roof ghost swaps which wing carries the main (taller)
ridge, as Rotate turns the ridge on a rectangle. Today it does nothing.

**Why now.** It was deferred in cycle 06 because `parseRoofParams` drops unknown keys and needs a
rules edit. It is now an S job in `roofs.ts`.

**Areas.**
- `shared/src/building/roofs.ts`: an optional `mainWing` bit in `RoofParams` (parse and string
  round-trip; default = today's choice, so stored L roofs are unchanged).
- `client/src/build/actions.ts`: `rotate` only.
- `client/src/build/meshes2.ts`: reads the bit.

**Risks.** Old roofs must render identically. Covered by a snapshot of ridge heights for stored
params.

**Dependencies / merge.** The only candidate touching `actions.ts` and `roofs.ts`.

**Acceptance sketch.**
1. Unit: params round-trip with and without `mainWing`; old strings parse to the same roof.
2. Unit: flipping moves the main ridge to the other wing.
3. One check added to `e2e-roofs`: rotate once, and B sees the main ridge on the other wing.

---

### G. House 4: the Seed House with garden plots (stage 1)

**What the player gets.**
- House 4 opens as **the Seed House**: a small room with a seed counter where you take a seed packet
  (one per world-day).
- Behind it is a row of shared garden plots. Anyone can plant a seed, and anyone can water once per
  world-day.
- A plant grows over real days, and only flowers if **two different players** watered it. The Gazette
  notes the first bloom.
- There are no owned plots, so nobody can squat on them.

**Why now.** It is the next public house (D1). It gives a reason to come back daily and to cooperate,
and it follows the proven Post House pattern.

**Areas.**
- World data: house_4 enterable with the same footprint, terrain-pad and door-width checks as the
  Post House, plus an interior spec and two stations.
- New `server/src/garden/`: plots in `world_kv` / `world_sets`, with no migration if it fits, else
  migration #8.
- Client: plot visuals by growth stage, and a panel.

**Risks.**
- **World data hash change.** Expected.
- **Placement next to existing player pieces.** The footprint is unchanged.
- **Plot grief.** None: there is no ownership and no removal by players.

**Dependencies / merge.** Separate files from everything else. M.

**Acceptance sketch.**
1. Unit and shared: reachability of the house and plots; the other buildings are unchanged.
2. Server: one seed per world-day; one watering per player per plant per world-day; growth needs two
   distinct waterers; restart persists.
3. `e2e-seedhouse` (port 2703):
   1. A takes a seed and plants it.
   2. B waters it.
   3. With a lowered growth time (env), it blooms on both clients.
   4. Restart keeps it. Zero console errors.

---

### H. Finer build culling

**What gets measurably better.** Fewer draw calls where houses cluster. Whole-group shadow culling
topped out at about −12% (cycle 03). This candidate splits only the largest instanced groups
(walls, floors, roofs) into smaller cells, or culls per instance for them.

**Why now.** The scene now has meadow decor, lanterns, overlay and drag ghosts, which is what the
vetter asked to measure against.

**Areas.** `client/src/build/BuildLayer.tsx` and `docs/perf/baseline.json`.

**Risks.** More groups means more calls at wide views, the same trade-off as cycle 02. Keep it only
if all baseline views improve or hold.

**Dependencies / merge.** The only `BuildLayer.tsx` editor.

**Acceptance sketch.** `perf:baseline`:
- the Town Square view's build calls drop by at least 15%;
- no view gets worse than +2%;
- visible triangles are not up.

## Recommended slate (5) and order

| Order | Candidate | Why in |
|---|---|---|
| 1 | **D. Meadow finish** (S-M) | Clears a held decision with a documented procedure and fixes visible cosmetics; merges first because it re-records the fixture everyone else runs against. |
| 2 | **C. Pickups / hidden wall-in** (S) | Closes an open hole; one module. |
| 3 | **B. Loft ladder** (M) | The small-house way up. It makes the 4x4 room (the common house since room drag) two-storey, directly serving "easy" and "room to grow". |
| 4 | **A. Living upstairs** (M) | Upstairs becomes a place to live (sit, multi-flight routes), plus the storey-2 flight seen in a browser. Merges after B. |
| 5 | **E. Steadier tests** (S) | Every cycle's QA has paid for these; cheap, and it makes the next cycles faster. |

If a sixth builder is free, add **F. Rotate on an L roof** (S): it touches only `roofs.ts`,
`actions.ts` (`rotate`) and `meshes2.ts`, and nothing above edits those. **G (Seed House)** and
**H (finer culling)** are good next-cycle items. G is the bigger new feature and deserves a cycle
where it is the headline; H is best measured after A and B add upstairs scenes.

**Shared files in the recommended slate:**
- `shared/src/building/*`:
  - B appends to `catalog.ts` and adds `ladderRule` to `stairs.ts`;
  - A edits `seats.ts`;
  - C edits `protected.ts`;
  - D, E and F (if added) touch none, except F's `roofs.ts`.

  So no two briefs share a module.
- `shared/src/levels.ts`: B appends `ladderTransition`, and A reads it only.
- `actions.ts` / `BuildUi.tsx`: none, or F's `rotate` only.
- **Merge order:** D → C → E → B → A (→ F).

## Not in this round (still on the list)

| Item | Note |
|---|---|
| Stairs 2b, part 2: helper stairs; overlay, map and picking per storey | After A; helpers get stairs only with a rule that keeps the owner unpinned (stairs and floors are removable over people already). |
| Clearable meadow nature with a covered-by-a-piece rule | Needs `clearing.ts` ownership and documented old-prefix filters in the whole-list tests. |
| Doors that close, stage 1 (no latch) | D6 constraints; best after the upstairs work settles. |
| Helper roofs (helpers stage 3) | Needs the design the cycle 06 vetter asked for (a helper's roof neither clears the owner's home on removal nor gets pinned). |
| T/U roofs; legacy roof tile migration | One `roofs.ts` brief, after F. |
| Rain, stage 1 | Same weather in every instance; perf before and after. |
| A second land patch | Only if the meadow fills. |
| World-wide online count | A standing chore. |

## Needs the owner

- **Real-device frame readings** (phones incl. Safari, a real GPU) with the Settings meter, before
  any adaptive quality.
- **Real Postgres / Supabase verification**, which needs a hosted database.
- Neither is proposed here.
