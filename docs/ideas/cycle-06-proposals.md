# Cycle 06 — Ideas committee proposals (short update)

Date: 2026-11-29. A read-only pass: no builds, tests, servers, browsers or git commands (cycle 05 is
being integrated). Sources: `cycle-05-proposals.md`, `cycle-05-decisions.md` (the ordered
"after cycle 05" list, glaze rulings), `backlog.md` (rows from cycles 04-05), the coordinator's
summary of what cycle 05 built, and the code named per proposal: `shared/src/building.ts` (2,540
lines, 12 sections), `shared/src/helpers.ts`, `shared/src/world/{meadow,nature}.ts`,
`shared/src/collision.ts`, `client/src/build/meshes2.ts`.

## Where we are

Cycle 05 built and is merging:
- **FP, the finishing pass:** a calm overlay, coursed-stone plinths, and the fire ring visible on the
  shore sand.
- **MD, Cove Meadow:** measured **+750 m² of land and +690 m² net buildable, +9.6%**.
- **RD, room drag and Floor this room:** a 4x4 room is one drag.
- **LR, joined L roofs:** L shapes only. QA found straight slopes, an odd shallow outer valley, and
  that Rotate does nothing on an L.
- **HP, helpers stage 1:** migration #7. **In practice helpers can rarely place anything.** Most
  houses stand on stone foundations, where helper ground pieces are barred, and helpers can't roof.
  The builder's verdict: "stage 2 is what makes it worth using".

The owner's signals are unchanged: building should be easy, there must be room to grow, and work
should come in small verified steps with fast cycles.

**Merge-conflict budget (asked for).** Two cycles in a row conflicted in `shared/src/building.ts`,
`client/src/build/actions.ts` and `BuildUi.tsx`. This slate keeps it to at most two proposals for
each:
- **`shared/src/building.ts`:** #2 helpers stage 2 and #3 glaze, at named functions. #0 (the split)
  is a pure move done before anyone branches.
- **`client/src/build/BuildUi.tsx`:** #3 only (the swatch).
- **`client/src/build/actions.ts`:** #5 only (one roof-rotate function).

The stairs engine (#4) is deliberately designed to stay **out** of `building.ts` this cycle.

## Cycle 06 slate (recommended priority order)

| # | Name | Type | Size | Browser |
|---|---|---|---|---|
| 0 | Split `building.ts` into modules (no behaviour change) — **step 0, before the others branch** | maintenance | S | none |
| 1 | Cove Meadow stage 2: an inviting meadow | update | M | new `e2e-meadow2.mjs` (port 2694, 4 checks) |
| 2 | Helpers stage 2: furnish and roof together | new feature | M | new `e2e-helpers2.mjs` (port 2695, 5 checks) |
| 3 | Workshop finale: glaze colours | new feature | M | new `e2e-glaze.mjs` (port 2696, 3 checks) |
| 4 | Stairs engine, stage 1 (behind `BUILD_UPSTAIRS`, off) | update (engine) | M | none (unit + server + equivalence) |
| 5 | L roofs that look right | update | S | 1 check added to `e2e-roofs.mjs` |

The mix is 2 new features, 3 updates and 1 maintenance item. #4 carries a performance gate (move
cost) and #0 is pure maintenance.

### Is the module split worth a slot? (honest answer)

**Yes, but only as step 0, or else at the very end.** `building.ts` mixes 12 concerns: catalog,
geometry, roofs and the roof tool, L outlines, the spatial index, protected zones, validation,
foundations, the walk surface, nature clearing, UI run helpers, seats and helper removal. Every
building feature lands in it, which is why the conflicts keep recurring.

A mechanical split is low risk *on its own* (a pure move, a barrel re-export, an exported-API
snapshot test). It is **high conflict if done in parallel**, because every other brief's edits would
land on moved code. So:
- **If the orchestrator can merge #0 first** (it is a 2-3 hour job) and branch #1-#5 from that
  merge, it pays off this cycle: #2 and #3 then edit different files.
- **If builders must branch from the verified cycle 05 commit**, do #0 **last**, after #1-#5 have
  merged, and it pays off from cycle 07.
- **Never in the middle.**

### File-by-proposal map

"W" = owns the file. "F:" = owns only the named functions or section. "A" = append-only (new entries
at the end; no edits to existing lines). Module names assume #0 has merged; without #0, read them as
the same-named sections of `building.ts`.

| File / area | 0 Split | 1 Meadow 2 | 2 Helpers 2 | 3 Glaze | 4 Stairs engine | 5 L roof look |
|---|---|---|---|---|---|---|
| `shared/src/building.ts` → `shared/src/building/*.ts` + barrel | W (move only) | | F: `support.ts` (`supportsOf`, helper support checks), `roofs.ts` (`roofEdgesSupported` host rule) | F: `catalog.ts` (4 variant entries + `unlockedBy`), `validate.ts` (one early-return lock check at the top of `validatePlacement`) | — (no edit) | |
| `shared/src/helpers.ts` | | | W | | | |
| `shared/src/homes.ts` (`houseFor` accepts a roof hosted by the owner) | | | F: `houseFor` | | | |
| `shared/src/world/nature.ts` | | A: meadow bushes/rocks after the seeded lists | | | | |
| `shared/src/world/meadow.ts`, `decor.ts`, `paths.ts` | | W / A / A | | | | |
| `client/src/world/Nature.tsx`, `Lamps.tsx` | | F: meadow flowers, trail lamps | | | | |
| new `shared/src/levels.ts` | | | | | W | |
| `shared/src/collision.ts` | | | | | F: optional `level` arg on `resolveMovement` / `isWalkable` (level 0 path untouched) | |
| `server/src/rooms/WorldRoom.ts` | | | | | F: `handleMove` level branch (flag) | |
| `server/src/rooms/schema.ts`, `shared/src/protocol.ts` (`PlayerStateView`) | | | A (protocol: refusal codes only, if any) | A (`S2C.buildUnlocked`) | A (`level` field) | |
| `server/src/building/index.ts` | | | F: place/remove checks for hosted roofs | F: new `setUnlocked()` + unlocked set in the first snapshot chunk | | |
| `server/src/activities/index.ts`, `server/src/env.ts`, `shared/src/activities.ts` | | | | W / A / A (project 7) | | |
| `client/src/build/BuildUi.tsx` | | | | F: style swatch (locked state) | | |
| `client/src/build/actions.ts` | | | | | | F: `rotate` on an L roof (flip the wing order) |
| `client/src/build/meshes2.ts` | | | | | | F: the L roof generator |
| new test files | `buildingApi.test.ts` | `meadowNature.test.ts` | `helpers2.test.ts` (shared, server) | `glaze.test.ts` (shared, server) | `levels.test.ts`, `levelEquivalence.test.ts`, server `upstairs.test.ts` | `lRoofLook.test.ts` |

**Parallel:**
- **#1, #4 and #5 share no file with anyone.**
- **#2 and #3** share `building.ts` / `server/src/building/index.ts` only at the named functions.
  After #0 they share no file in `shared/`. Build them in parallel; **merge #2 before #3**.
- **Merge order:** 0 → 1 → 5 → 4 → 2 → 3.
  - #0 goes first or last, as above.
  - #1 and #5 are small and isolated.
  - The engine (#4) lands before the two `building.ts` editors, so their regression runs cover it
    with the flag off.

**Common rules:**
- Real multiplayer only; server-authoritative.
- Player text: sanitize + filter + caps; refused while chat-muted; rate-limited; reportable.
- Procedural assets; desktop and phone.
- Zero console errors.
- "Twice in a row" means two consecutive green runs of the named suite.
- New suites use ports 2694-2699 and go in `e2e-all.mjs`.
- No AI or model names.

---

### 0. Split `building.ts` into modules (no behaviour change)

**Type:** maintenance · **Size:** S · **Step 0** (see above)

**What gets measurably better.** Future building work stops colliding: the file with 12 concerns
becomes about 10 files of 100-400 lines. Nothing changes for players.

**Files / areas.**
- New `shared/src/building/`:
  - `catalog.ts` (kinds, `PIECES`, variants);
  - `geometry.ts` (footprints, mounts, colliders, `pieceTop`);
  - `index.ts` (`PieceIndex`);
  - `protected.ts` (margins, `buildableAt*`);
  - `validate.ts` (`validatePlacement`, `supportsOf`, `baseHeightFor`, refusal text);
  - `foundation.ts` (`groundRange`, `foundationBase`, `foundationOf`, `doorStairsOf`);
  - `walk.ts` (`walkSurfaceAt`);
  - `nature.ts` (clearing);
  - `roofs.ts` (params, span tool, L outline, `roofTargetAt`, `footprintPartsOf`);
  - `seats.ts`;
  - `run.ts` (`stackOnto`, `nextInRun`);
  - `removal.ts` (`directDependents`, `cascadeRemoval`, `removalPlan`, `homePropped`).
- `shared/src/building.ts` becomes `export * from './building/…'`, so **no import elsewhere
  changes**.
- `helpers.ts` keeps importing types from `./building.js`.
- Function bodies are moved byte for byte.

**Risks.**
- **Circular imports between the new modules.** Order modules by dependency (catalog → geometry →
  index → protected → foundation → validate …). The typecheck and a test that imports the barrel
  first catch cycles.
- **A silent change hiding in a "move".** The criteria below forbid it.

**Acceptance criteria.**
1. Before the move, a script records the sorted list of exported names and kinds (function, const,
   type) of `@elsewhere/shared`. `shared/test/buildingApi.test.ts` asserts the list is identical
   after the move.
2. A body-identity check (a small script in the PR, not committed): for every exported function,
   the normalized source text (whitespace-insensitive) equals the original. Any intended difference
   is zero.
3. Every existing test passes **unchanged** (no test file edited except the new one). `npm run
   typecheck` and `npm run build` are green, and the client bundle size is within ±1%.
4. `npm run e2e:build2` and `e2e:terrain` pass once on the split tree.
5. ARCHITECTURE "Player building" points at the module map.

---

### 1. Cove Meadow stage 2: an inviting meadow

**Type:** update · **Size:** M · **No `building.ts` change**

**Player-visible result.**
- **Arriving:** the meadow stops looking unfinished. The Residential lane now ends at a pair of
  low fieldstone gateposts with the "Cove Meadow" signpost. The trail is a clear gravel path, wide
  enough to read at the default zoom, curving into the meadow and through to its northern tip, with
  five lanterns along it that glow from dusk.
- **The field:** wildflower drifts in the meadow's own colours (sea-pink, buttercup, clover) sway in
  the wind, and a few clumps of meadow bushes and small rocks dot the field. You can clear those like
  any bush or rock, they grow back like any other, and they never block a path or the trail.
- **Still for building:** most of the field stays open; the flowers are underfoot, not obstacles.

**Why now.** The meadow (+9.6% buildable land) only helps if players go there and want to build
there. Stage 1 was bare by design; this is #2 on the vetter's ordered list.

**Files / areas.**
- `shared/src/world/meadow.ts`: `MEADOW_NATURE`, a separate deterministic seeded list (its own seed;
  ids `meadow_bush_N`, `meadow_rock_N`; wildflower patches as decor, not nature).
  - At most 24 bushes and 8 small rocks.
  - None within the trail + 1.5 m, the gateposts, the signpost, or the shore band.
  - Total footprint ≤ 6% of the meadow, so most of the field stays open.
- `shared/src/world/nature.ts` (append only): the exported `BUSHES` / `ROCKS` become the seeded
  lists **followed by** the meadow lists. The old entries are untouched (ids, positions, order), so
  every cleared record stays valid. `clearableNature`, `natureBlocking` and regrowth pick the new
  entries up without edits.
- `shared/src/world/paths.ts` (append): the trail polyline into the meadow (wider), `natureNeutral`.
- `shared/src/world/decor.ts` (append): gateposts (solid, small) and 5 trail lanterns (lit by
  `lightsShouldBeOn`), placed inside the trail's protected band.
- Client:
  - `Nature.tsx` (meadow flowers in the existing instanced flower mesh, meadow palette);
  - `Lamps.tsx` (lantern glow within the existing point-light budget: halos only, no new point
    lights).

**Risks.**
- **Shifting old nature ids.** Covered by the frozen-list test.
- **Crowding the build land.** Covered by the cap and the measured buildable share.
- **Perf:** flowers are instances. The cap is ≤ +2% whole-frame triangles at the meadow view
  (`perf:baseline`).

**Acceptance criteria.**
1. `shared/test/meadowNature.test.ts`:
   - the first N entries of `BUSHES` / `ROCKS` / `TREES` equal the frozen cycle 05 lists;
   - meadow entries have unique `meadow_` ids, lie inside the meadow, and clear the trail by 1.5 m,
     the gateposts and the signpost;
   - they are clearable by `validateClear` and regrow by `canRegrow`;
   - meadow buildable share (G's sampler) stays ≥ 90% of cycle 05's measured meadow buildable area.
2. `npm test`, typecheck and `perf:baseline` pass with the meadow view at ≤ +2% triangles.
3. `npm run e2e:meadow2` (new, port **2694**, desktop A + Pixel 7 touch B), twice in a row, **four
   checks**:
   1. Both clients draw the gateposts, the 5 lanterns and the meadow nature counts from
      `snapshot()`. At `?time` night (dev) or a world time past dusk (server env), the lanterns glow.
   2. B clears a meadow bush by touch; A sees it gone; B builds a crate on its spot.
   3. A walks the trail by click-to-move from the gateposts to the north tip without a correction.
   4. Restart: the cleared bush stays cleared; zero console errors.
4. Screenshots (`docs/screenshots/meadow/`) by day and night, desktop and phone: the entrance, the
   trail and the field. Review bar: inviting, the same palette as the island, not cluttered.

---

### 2. Helpers stage 2: furnish and roof together

**Type:** new feature · **Size:** M · **No migration** (#7's `host_profile_id` suffices)

**Player-visible result.** A helper can now do what friends actually do in a house:
- **Furnish any floor** of your home: chairs, beds, rugs, lamps and shelves on **your floor tiles**,
  including in houses that stand on stone foundations. This was the common case stage 1 barred.
- **Put the roof on:** a house roof (gable, hip or L) on your walls.

Your home still counts as your home with a helper's roof on it. You (the host) can remove anything a
helper placed for you, at any time, and removing your floor or your wall takes whatever a helper
rested on it, with a notice to them. Helpers still can't put down ground walls or floors of their
own. The house's shape stays yours.

**Why now.** Stage 1 shipped but is rarely usable (cycle 05 QA and the builder). This is the stage
that makes "build with friends" real. It is #5 on the vetter's list, promoted because stage 1 is
already live and disappointing.

**The no-grief argument.**
- **Pieces only rest on the host.** Every helper piece rests on the owner's pieces: a floor tile, a
  wall, a surface.
- **The owner is never pinned.** The owner never rests anything on helper pieces, and their removal
  always cascades anyone resting on them (cycle 05 rule).
- **The host can always remove.** The host can always remove any hosted piece (`host_profile_id`).
- **Helpers are never trapped out of their own pieces.** A helper can always remove their own pieces
  top-down. Nothing rests on helper pieces: furniture and roofs are tops.

So nobody is griefed out of their own pieces.

**Files / areas.**
- `shared/src/helpers.ts` (W): `helperMayPlace`.
  - **Ground furniture:** a ground-level non-structure piece standing on an owner's floor tile has
    that floor as its support, so it is allowed in propped houses. Bare ground stays refused in a
    propped house, as today.
  - **Roofs:** `HELPER_ROOF_KINDS` no longer refuses a `house_roof` whose every supporting wall is the
    owner's. Legacy roof tiles, gables and chimneys stay refused.
- `shared/src/building/validate.ts` (or the `supportsOf` section): an owner's ground floor tile
  under a helper's ground furniture counts as its support. **For helper pieces only**, so nothing
  changes for anyone else. That makes cascade-on-floor-removal work through `directDependents`.
- `shared/src/building/roofs.ts` (`roofEdgesSupported`): a helper's roof is supported by the host's
  walls.
- `shared/src/homes.ts` `houseFor`: the owner's `house_roof`, **or** one with `hostId === owner`.
- `server/src/building/index.ts`: place stores `host_profile_id` for these as in stage 1.
- The selection card's "added by" works unchanged.

**Risks.**
- **The cascade and support graph now include floor → furniture for helper pieces.** Answered by the
  property test (both directions, now including floors and roofs) and the "no relation → identical"
  fixture.
- **The homes rule changes.** A home whose roof is a helper's roof clears if the host removes that
  roof, which is the same as today with your own roof.

**Acceptance criteria.**
1. `shared/test/helpers2.test.ts`:
   - a helper's chair on the owner's floor tile in a **propped** house → ok;
   - on bare slope in that house → refused (`helper_propped`);
   - a helper's house roof on the owner's walls → ok, and on a mix of owner and someone else's walls
     → refused;
   - helper gable / chimney / legacy tile → refused;
   - the owner removes the floor tile → the chair cascades;
   - the owner removes a wall → the helper roof cascades;
   - the host removes a hosted roof after uninvite → ok;
   - `houseFor` accepts a hosted roof and rejects a roof by a non-host;
   - property test, 500 random sequences incl. floors and roofs: afterwards every player can remove
     everything they own, top-down, and every host everything they host.
2. The fixture of 2,000 placements validates identically with no relations. All existing building,
   roof, slope, drag, helpers stage 1 and homes tests are green and unchanged.
3. `server/test/helpers2.test.ts`: a forged helper roof on someone else's walls → refused;
   `host_profile_id` set for hosted roofs and furniture; restart keeps them.
4. `npm run e2e:helpers2` (new, port **2695**, desktop A owner + Pixel 7 touch B helper; A's propped
   house with floors staged through the real server path), twice in a row, **five checks**:
   1. B places a bed and a rug on A's floor in the propped house; A sees them with "added by B".
   2. B puts a house roof on A's walls; A sees one roof; A's home label still shows.
   3. A removes one floor tile under B's bed; the bed goes on both clients and B gets the notice.
   4. A uninvites B, then removes B's roof; it goes on both.
   5. Zero console errors.

---

### 3. Workshop finale: glaze colours

**Type:** new feature · **Size:** M · **No migration**

**Player-visible result.** Bram has one last project, **"Glazes for the kiln"**. When the town
finishes it, every builder gets **two glazed roof colours** (sea-green, honey) and **two painted
wall colours** (sage, oxblood) for existing pieces. Until then those swatches sit greyed:
"Made at the Workshop — stage 1 of 3". The Gazette names who did the work, and the Workshop ends its
list with something to show on every street.

**Why now.** It is #1 on the vetter's ordered list, deferred from cycle 05 only to avoid a third
editor of the same code. This cycle it is one of the two permitted `building.ts` editors, and the
only `BuildUi.tsx` editor.

**Files / areas.** As ruled in cycle 05:
- `shared/src/activities.ts`: append project 7 with `unlocks`.
- `shared/src/building/catalog.ts`: the four variants flagged `unlockedBy: 'glazes'`.
- `validate.ts`: **one separate early-return lock check** at the top of `validatePlacement` (reason
  `locked`, with its text).
- `server/src/building/index.ts`: **its own `setUnlocked()`**, and the unlocked set in the first
  snapshot chunk plus `S2C.buildUnlocked`.
- `server/src/activities/index.ts`: completion calls it; `WORKSHOP_MIN_PROFILE_AGE_MINUTES` (default
  30) applies to distinct-contributor counting, read in `server/src/env.ts`.
- **Every existing suite that finishes a project** (`e2e:activities`, `e2e:combined`) gets
  `WORKSHOP_MIN_PROFILE_AGE_MINUTES=0` in its server env. That is a one-line env addition per
  suite, with no change to checks.
- Client: the `BuildUi.tsx` swatch locked state; colours in the materials table.

**Risks.**
- **The contribution-counting change.** Answered by the env override, its README entry and the
  suites set to 0.
- **The palette fit** of the four colours. Reviewed by screenshots next to the existing swatches.

**Acceptance criteria.**
1. `shared/test/glaze.test.ts`:
   - project 7 is last;
   - each locked variant is refused (`locked`, with text) and accepted after unlock;
   - **every pre-existing kind × variant is never gated** (exhaustive).
2. `server/test/glaze.test.ts`:
   - completion unlocks in every room instance and survives restart;
   - a forged locked placement is refused;
   - a late joiner gets the set;
   - profiles younger than the threshold do not count as distinct, and do with the env at 0.
3. `npm test` and typecheck are green. `e2e:activities` and `e2e:combined` pass with the env line
   added and their checks unchanged.
4. `npm run e2e:glaze` (new, port **2696**, desktop A + Pixel 7 touch B; projects 1-6 seeded complete
   through the server; lowered `WORKSHOP_STAGE_*`, age 0), twice in a row, **three checks**:
   1. A and B finish project 7; both palettes show the four swatches unlocked.
   2. B places a sea-green house roof; A sees it in that colour; restart, still unlocked.
   3. Zero console errors.
5. Screenshots: swatches locked and unlocked, and a house in each new colour by day and night.

---

### 4. Stairs engine, stage 1 (behind `BUILD_UPSTAIRS`, off by default)

**Type:** update (engine) · **Size:** M · **No `building.ts` edit, no UI**

**Player-visible result.** None yet, by design: with the flag off, the game is identical. This is
the engine that lets cycle 07 add a **Stairs** piece so players walk onto their upper floors. That
doubles the usable room of every two-storey house: room to grow without new land.

**Why now.** It is #3 on the vetter's list. The rulings so far: behind a flag; level-0
byte-identical with a property test; Unstuck from level 1; not in the same cycle as other
`walkSurfaceAt` / `validatePlacement` editors. This design keeps it **out of `building.ts`**, so it
can run alongside #2 and #3.

**Files / areas.**
- New `shared/src/levels.ts` (pure, reads the piece index; edits nothing in `building.ts`):
  - `levelSurfaceAt(index, p, level)`: the top of an upper floor at that level, or null;
  - `levelColliders(index, level)`: the walls and solid furniture of that storey, from the existing
    `pieceColliders` geometry, called per level;
  - `STAIRS_SPEC`: a stairs footprint (2 x 3 m, rising one storey) defined as data here. The
    catalog entry and mesh come in stage 2;
  - `stairsTransition(index, from, to, level)`: the level after a move, which changes only when the
    move crosses a stairs footprint along its run.
- `shared/src/collision.ts`: `resolveMovement` / `isWalkable` gain an optional trailing
  `level?: number`.
  - `undefined` or `0` takes **exactly** today's code path, with no extra branch inside the hot loop:
    a separate exported function for level ≥ 1 that reuses the sub-stepping with the level's
    collider grid.
  - Edges of an upper floor act as walls (no walking off into the air).
- `server/src/rooms/schema.ts` + `PlayerStateView`: append `level` (default 0).
- `server/src/rooms/WorldRoom.ts` `handleMove`, when `BUILD_UPSTAIRS` is on:
  - a level change is accepted only through `stairsTransition`;
  - a forged level is corrected;
  - the reconnect resume keeps the level;
  - Unstuck resets to 0 at the Town Square.
- With the flag off, `level` stays 0 and the branch is never entered.
- `server/src/env.ts`: `BUILD_UPSTAIRS` (default off).
- Client: none this stage. Remote characters' y keeps today's ground height while the flag is off.

**Risks.**
- **The movement hot path.** Answered by:
  - the separate function for upper levels;
  - the equivalence property test;
  - a micro-benchmark gate (level-0 `resolveMovement` time within ±3% of before).
- **Schema append** changes the patch format for every client. The field defaults to 0, and existing
  e2e suites must pass unchanged.

**Acceptance criteria.**
1. `shared/test/levelEquivalence.test.ts`: 20,000 random level-0 moves (fixed seed) across the town,
   interiors, built pieces and the meadow give **identical** results (x, z, every float) through
   `resolveMovement(from, to, r)` and `resolveMovement(from, to, r, 0)`, compared with a frozen
   fixture recorded before the change.
2. `shared/test/levels.test.ts`:
   - `levelSurfaceAt` on a two-storey fixture house;
   - upper-floor edges block;
   - level-1 walls block at level 1 and not at level 0;
   - `stairsTransition` up and down along the run only (stepping onto the side of a stairs footprint
     doesn't change level);
   - a micro-benchmark: level-0 `resolveMovement` mean time within ±3% of the recorded baseline
     (logged; fails only beyond 10% to avoid noise).
3. `server/test/upstairs.test.ts` with `BUILD_UPSTAIRS=1`:
   - a scripted walk up a fixture stairs reaches level 1, and down returns to 0;
   - a forged `level: 1` move without stairs → corrected;
   - Unstuck from level 1 → level 0 at the Town Square;
   - reconnect resumes level 1 at the saved spot.

   With the flag off, `level` is always 0 in state.
4. `npm test` and typecheck are green. `npm run e2e:all` (flag off) is green on the final tree, with
   no check changed.

---

### 5. L roofs that look right

**Type:** update · **Size:** S

**Player-visible result.**
- **Slopes:** L roofs get the slight eave kick and tile-course curve the rectangle gables have,
  instead of dead-straight slopes.
- **The outer corner** reads as a proper hip-and-valley meeting, not a shallow odd line on unequal
  wings.
- **Rotate** on an L roof does something useful: it swaps which wing carries the main ridge (the
  taller one), like Rotate turns the ridge on a rectangle.

**Why now.** These are cycle 05 QA findings on a feature the owner cares about (roofs), and they are
cheap. The work stays in two functions, so it doesn't add to the conflict budget.

**Files / areas.**
- `client/src/build/meshes2.ts`: the L roof generator. Reuse the rectangle gable's course-curve and
  eave-kick profile per wing, and rebuild the outer corner as a hip/valley pair from the same ridge
  heights.
- `client/src/build/actions.ts` (`rotate` only): on an L ghost, flip a `mainWing` bit in the roof
  params.
- `shared` reads the existing `outline` param plus that one optional bit. The parse in `roofs.ts`
  already ignores unknown keys; **confirm that before relying on it, else this becomes a
  `parseRoofParams` edit and #5 joins the `building.ts` budget**. Default = today's choice, so old L
  roofs render as before apart from the mesh look.

**Risks.**
- **Triangle cost.** The bound: ≤ two separate rectangle roofs of the same wings, as in cycle 05.
- **The cutaway clip and picking** use the same bounds, so they are unaffected.

**Acceptance criteria.**
1. `client/test/lRoofLook.test.ts`, for L outlines in four orientations, two chiralities and unequal
   wings:
   - facets meet within 1 mm;
   - eave line and corner heights equal today's;
   - the outer corner has a hip and a valley edge that meet at the ridge height;
   - triangles ≤ two separate roofs;
   - with `mainWing` flipped, the main ridge is on the other wing.
2. Old L roof params render with the default wing (snapshot of ridge heights).
3. Before/after screenshots of the L house at four rotations, day and night.
4. `npm test` and typecheck are green. **One check added to `e2e-roofs.mjs`**: an L roof rotated
   once, and B sees the main ridge on the other wing. Existing checks unchanged.

---

## Considered and not in this slate

| Item | Why not now |
|---|---|
| Walking upstairs (stairs stage 2: piece, prediction, per-level nav, cutaway by storey) | Needs #4 merged; cycle 07, first. |
| Doors that close (no latch) | After stairs stage 2 (it reuses the level engine's pattern for any `resolveMovement` change). |
| Pickups / hidden discoveries wall-in hole | Would be a third `building.ts` editor (`protected.ts`). It is S: first in cycle 07, or a chore right after #0 merges if the orchestrator has a gap. |
| Finer build culling | A `BuildLayer.tsx` measurement job; next perf slot, once meadow nature and the lanterns are in the scene. |
| Seed House, rain, T/U roofs, legacy roof migration, second land patch, world-wide online count | Kept on the list (below). |
| Guest book "signed through a wall" never shown refused in a browser | One check; add to `e2e:homedoor` the next time that suite is touched (QA chore). |

## After cycle 06 (refreshed, in order)

1. **Walking upstairs (stairs stage 2)** (update, M). The Stairs piece in the palette and the
   catalog; client prediction and remote y per level; one NavGrid per storey joined at stairs; the
   built cutaway hides storeys above the player; sitting upstairs works; removal of stairs or a floor
   with someone on it refused. `BUILD_UPSTAIRS` on by default when green. It edits `building.ts`
   (catalog, `walkSurfaceAt` delegating to `levels.ts`), so it is one of that cycle's two editors.
2. **Pickups and hidden discoveries can't be walled off** (maintenance, S). A ring rule or larger
   margins in `protected.ts`; measure first.
3. **Doors that close, stage 1 (no latch)** (update, M). Binding D6 constraints: exit never depends
   on an interaction, inside from the owner-only home room, flag plus the equivalence pattern.
4. **House 4: the Seed House with garden plots** (new feature, M). Post House checks; plots need
   waterings by two different players; no owned plots.
5. **Finer build culling** (performance, S-M). Measured with the meadow nature, lanterns, overlay
   and drag ghosts in the scene.
6. **Helpers stage 3** (new feature, S-M), only if stage 2 shows demand. Helper ground walls on the
   host's foundation level, with the owner's roof support still owner-only.
7. **Rain, stage 1** (update, S-M). The same weather in every instance; perf baseline before and
   after.
8. **T/U roofs; legacy roof tile migration** (update / maintenance).
9. **A second land patch** (new feature, M). Only if the meadow fills, with the same bit-identical
   method and frozen nature.
10. **World-wide online count** (update, S). A standing chore.
11. **Needs the owner:** adaptive quality (real-device readings) and real Postgres / Supabase
    verification.
