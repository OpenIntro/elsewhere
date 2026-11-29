# Cycle 07 — Vetting decisions

Date: 2026-11-29. **The owner decided the slate:** D (Meadow finish), B (Loft ladder) and A (Living
upstairs), from `cycle-07-proposals.md`. C, E, F, G and H stay in the backlog. This file turns the
three into binding briefs.

Base: the verified cycle 06 commit `e0c34b6`. Read-only pass; nothing was built, tested or launched.
Checked:
- `shared/src/building/{stairs,seats,catalog,validate}.ts`, `shared/src/levels.ts`,
  `shared/src/world/{meadow,colliders}.ts`;
- `shared/test/{levelEquivalence,meadow,meadowDecor}.test.ts` and the fixtures;
- `server/test/{upstairs,stairs}.test.ts` and the fixtures;
- `server/src/rooms/WorldRoom.ts` (`teleport` l.713-719, `handleInteract` l.601-612);
- `server/src/interactions/index.ts` (`freeSeat` l.136);
- `server/src/building/index.ts` (`interact` l.763; occupied-seat refusal; cascade stand-up);
- `client/src/build/stairsState.ts`, `client/src/world/{Water,Terrain}.tsx`.

Format as in cycle 06:
- every brief is S or M;
- no two briefs edit the same function (the unavoidable overlaps are listed, with who goes second);
- each brief has at most one browser suite of ≤ 5 checks, desktop + phone, through `launchBrowser`;
- builders run only typecheck, unit tests and their own suite;
- one combined QA run uses the "Regressions QA must watch" table.

**No migration** (#8 stays free). Every brief keeps the hard limits: real multiplayer only,
server-authoritative, nobody trapped or griefed out of their pieces or home, no money or external
services, procedural assets, desktop and phone.

## Verdicts

| Brief | Candidate | Type | Size | Verdict |
|---|---|---|---|---|
| **MF** | D. Meadow finish | update / maintenance | S-M | **approved with changes**: covers **three** recorded fixtures, not one; the coast fix is render-only; no browser suite |
| **LD** | B. Loft ladder | new feature | M | **approved with changes**: adds a level-aware teleport (stage 1 resets every teleport to level 0); ladders count as a way down; exports a generic `levelLinks` |
| **LU** | A. Living upstairs | update (stairs 2b, part 1) | M | **approved with changes**: seat exits checked on the same storey; the existing occupied-seat rule stated for upstairs; routes cross stairs **and** ladders through LD's `levelLinks`, ≤ 3 links |

## Order

1. **MF first and alone.** It re-records the movement fixtures everyone tests against. QA runs the
   full gate once after it merges.
2. **LD may start in parallel with MF from `e0c34b6`.** No file overlaps, and LD changes nothing on
   level 0. Before merging, LD **rebases onto MF** and re-runs its unit tests and suite against MF's
   re-recorded fixtures. It merges second.
3. **LU branches after LD has merged** and merges last. It consumes LD's level-aware teleport and
   `levelLinks`, and edits two functions LD also edits (listed below).

## Ownership overview

| File / function | MF | LD | LU |
|---|---|---|---|
| `shared/src/world/meadow.ts` (`MEADOW_DECOR_SOLID`) | ✔ | | |
| `shared/test/fixtures/moves-level0.json`, `server/test/fixtures/moves-level0-room.json`, `server/test/fixtures/unseated-moves.json` (re-record, only if they differ) | ✔ | | |
| `shared/test/levelEquivalence.test.ts`, `server/test/upstairs.test.ts`, the SU stand-up test (header + diff rule), `shared/test/meadow.test.ts`, `shared/test/meadowDecor.test.ts` (pins) | ✔ | | |
| new `shared/test/fixtureDiff.ts` (helper), `scripts/rerecord-movement-fixtures.mjs` | ✔ | | |
| `client/src/world/Water.tsx`, `client/src/world/Terrain.tsx` (shading only) | ✔ | | |
| `shared/src/building/catalog.ts` (append `ladder`) | | ✔ | |
| `shared/src/building/stairs.ts`: new `ladderRule`, `laddersOf`, `levelLinks`; edits to `routeDownExists`, `safeDropFor` | | ✔ | |
| `shared/src/building/validate.ts`: ST's one stairs line (add the `ladder` dispatch) | | ✔ | |
| `shared/src/helpers.ts`: append `'ladder'` to `HELPER_GROUND_STRUCTURE` | | ✔ | |
| `shared/src/levels.ts`: new `LadderPlacement`, `ladderSpots` (append) | | ✔ | read |
| `server/src/rooms/WorldRoom.ts` `ctx.teleport` (optional `level`) | | ✔ | uses |
| `server/src/rooms/WorldRoom.ts` `handleInteract` (level check) | first: a ladder spans two levels | | second: drop the "Sitting upstairs comes later" refusal |
| `server/src/building/index.ts` `interact` (bp: route) | | first: ladder branch | second: seat branch only |
| `server/src/building/index.ts` `relocateStranded` (counts ladders through `routeDownExists`) | | ✔ | |
| `shared/src/building/seats.ts` | | | ✔ |
| `server/src/interactions/index.ts` `freeSeat` / `sit` (level-aware exit) | | | ✔ |
| `client/src/player/navigation.ts`, `pathfinding.ts` (multi-link routes) | | | ✔ |
| `client/src/player/LocalPlayer.tsx` (climb tween + correction with level) | | ✔ | |
| `client/src/game/RemotePlayers.tsx` (climb tween; seated y upstairs if needed) | first | | second (seated branch only) |
| `client/src/player/interaction.ts` (ladder targeting from both levels) | | ✔ | |
| new `client/src/build/ladderMesh.ts` + a `case 'ladder'` line in `meshes2.ts` | | ✔ | |
| `scripts/e2e-ladder.mjs` (port 2699) | | ✔ | |
| `scripts/e2e-upstairs.mjs` (port 2698) | | | ✔ |
| `package.json`, `scripts/e2e-all.mjs` | | one line each | one line each |
| README / ARCHITECTURE | own paragraphs | own paragraphs | own paragraphs |

`BuildUi.tsx` and `actions.ts` are edited by nobody: the palette is catalog-driven.

---

## Brief MF — Meadow finish: solid posts, a documented fixture re-record, coast cosmetics (S-M)

### Verdict and changes

Approved with changes.
- **Missed: there are three recorded movement fixtures, not one.** The shared
  `fixtures/moves-level0.json` (2 of 2,000 moves differ, as measured by cycle 06 QA), the server
  `fixtures/moves-level0-room.json` (2,000 moves through `handleMove`, plus a sha over 20,000), and
  SU's `unseated-moves.json`. Each is replayed against the real island colliders, so each may
  change. The procedure covers all three.
- **The coast fix is render-only.** `Terrain.tsx` already reads `landDistance`; the straight foam
  line and the dark patch come from the water shading. Nothing in `shared/` (terrain heights, the
  meadow profile, `landDistance`) may change: that would move far more than 2 moves and break the
  bit-identical old-land guarantee.
- **No browser suite.** Collision is server-authoritative and covered by unit and server tests; the
  look by screenshots.

### Scope

1. **Collision on.** `MEADOW_DECOR_SOLID = true`, so the gatepost and lantern colliders join
   `COLLIDERS`. `worldDataHash` changes by design, and `server-integration` follows the shared
   data.
2. **The re-record procedure**, written into the header of each fixture's test file and into
   ARCHITECTURE ("Movement fixtures"):
   1. Run `node scripts/rerecord-movement-fixtures.mjs --dry`. It replays every fixture on the new
      tree and prints each changed row (inputs, old output, new output, and the distance from the
      move's start, end and swept segment to the nearest **new or changed** collider).
   2. The **rule**: a change is allowed only if that distance is ≤ 1.5 m for every changed row. The
      script exits non-zero otherwise.
   3. Only if it passes, run without `--dry`. It rewrites the fixtures and records in each fixture
      file `{ previousSha256, recordedAt: <commit>, reason, changedRows: [...] }`.
   4. Commit the fixtures and the printed diff in the PR description.

   Shared helper `shared/test/fixtureDiff.ts` (pure): `diffRows(old, new)` and
   `nearestColliderDistance(row, colliders)`.
3. **The diff rule is enforced in the tests, not only in the script.** `levelEquivalence.test.ts`
   and the two server fixture tests load the recorded `changedRows` and the previous outputs. They
   assert that every row whose output differs from the **previous** recording lies within 1.5 m of
   a `MEADOW_DECOR` collider, and that all other rows equal the previous recording exactly. A future
   change that moves any other row fails.
4. **The walkability pins** in `meadow.test.ts` and `meadowDecor.test.ts` are updated to the
   measured values, each with a comment citing this brief:
   - spawn flood fill 37,857 → 37,830 (or the value measured), with the new sha;
   - "every non-walkable meadow cell is under the signpost" becomes "under the signpost or a
     `MEADOW_DECOR` post", with the measured cell list (QA saw one cell 2.26 m from the signpost);
   - the "cycle 05 colliders are an unchanged prefix" check stays: posts are **appended**, and
     `OLD_COLLIDERS.length` stays 424.
5. **Coast cosmetics**, in `Water.tsx` / `Terrain.tsx` only:
   - remove the straight foam line at the meadow's north join (likely the baked depth/land mask's
     resolution or extent there);
   - remove the dark patch at the south tip (likely shallow-water shading or terrain colour where
     `landDistance` meets the seabed).

   Diagnose first and write the cause in the PR. Shading only.

### Scope out

Meadow nature, any `shared/` terrain or meadow change, new decor, a browser suite.

### Hard constraints (each with a test)

1. Old-land terrain stays bit-identical (`meadow.test.ts` AC1, unchanged).
2. Nature ids, clearable sets and tree answers are unchanged (pinned hashes, unchanged).
3. Only moves near a meadow post change. The diff rule above is checked by tests on all three
   fixtures.
4. Nothing is cut off: every walkable meadow cell is still reachable from the Town Square spawn. The
   trail's walking line keeps ≥ 0.9 m free beside each post (`meadowDecor.test.ts`, now against the
   real `COLLIDERS`).
5. No placement verdict changes: `buildableAt` and validation give the same results at every
   meadow sample point (posts stand on already-protected ground).

### Acceptance criteria

1. `node scripts/rerecord-movement-fixtures.mjs --dry` prints the changed rows. Every one is within
   1.5 m of a post (expected about 2 in the shared fixture; the server fixtures as measured). The
   output goes in the PR.
2. The three fixture tests pass and enforce the diff rule (criterion 3 of the scope).
3. **Server proof:** `server/test/meadowPosts.test.ts`, through `handleMove`:
   - a walk straight at each gatepost and each lantern post ends outside its collider, with a
     correction;
   - walking the trail centreline from the gateposts to the north tip gives no correction.
4. `meadow.test.ts` and `meadowDecor.test.ts` pass with the updated pins and comments. All other
   tests pass unchanged. `npm test` and typecheck green.
5. `npm run perf:baseline`: the meadow view and the existing views are within the committed
   tolerance (triangles +2%, calls +2), and posts add no draw calls.
6. Screenshots (`docs/screenshots/meadow/coast-*`): the north join and the south tip, before and
   after, day and night, desktop and phone. Review: no straight foam line, no dark patch, and the
   shore reads continuous with the old island.
7. README: one sentence (the posts are solid). ARCHITECTURE: "Movement fixtures" (the procedure).

### Ruling (orchestrator, after the builder's first stop)

The first `--dry` run with the posts solid broke the literal rule. The walks are chained, so one move
changed by a post also changes the moves after it. Stopping was correct. The rule is restated, not
loosened in intent. A re-record is accepted only if all of these hold, enforced by the script and by
the diff-rule tests:
1. Replaying with the meadow decor colliders off reproduces the previous recording exactly (previous sha).
2. Every **direct** change is within 1.5 m of a meadow decor collider. A direct change is a move whose
   starting state (position, level, carried budget) equals the previous recording's but whose result
   differs.
3. Every other changed row is a **knock-on**. Its starting state differs, it follows a direct change in
   the same chained walk segment, and the changes end at or before that walk's next re-seat (25 moves
   in the shared walk, 100 in the room walk). A changed row after a re-seat with no direct change before
   it in its segment fails.
4. The script prints, per fixture, the direct changes (with distance) and the knock-on runs (start, end,
   length), and the fixture stores them.

How the walks are generated does not change.

**Outcome:** the builder stopped a second time under clause 3. In the server room fixture, stored rows
#800–807 differ from the previous recording only in the carried move budget, by about 2e-14. That
residue is left over from the direct change at #782 and survives the re-seat at move 800. Until it
reaches the cap at #808, the room fixture breaks clause 3. Nothing was re-recorded, and
`MEADOW_DECOR_SOLID` stays off pending a further ruling.

### Ruling 2 (orchestrator)

Clause 3 is defined by causation, not by segment boundaries:

3'. A knock-on row is a changed row whose starting state differs from the previous recording. Every
knock-on row must follow directly after another changed row, direct or knock-on. So each run of
changed rows starts with a direct change (clause 2) and continues without a gap until the starting
state again equals the previous recording. A changed row that is not direct and whose predecessor is
unchanged fails. Sanity cap: no run may be longer than 150 rows.

There is no numeric tolerance: a 2e-14 budget residue is a real difference and is recorded as a
knock-on. Clauses 1, 2 and 4 stand. Rows #800–807 now pass as the tail of the run that starts at #782.

### Regressions QA must watch

`e2e:meadow`, `e2e:meadow2`, `e2e:terrain`, `e2e-player` (movement, reconnect), `server-integration`
(new hash), `perf:baseline`, and the load test (0 corrections).

---

## Brief LD — A loft ladder for small rooms (M)

### Verdict and changes

Approved with changes.
- **Missed: every teleport resets to level 0** (`WorldRoom` `teleport` l.719, by stage 1's
  design). A climb is a server-side move to another level, so LD adds an **optional `level`
  argument** to `ctx.teleport` (default unchanged: 0). LU reuses it.
- **Missed: ladders must count as a way down in all three safety functions**, not just in
  `routeDownExists`. `safeDropFor` also offers a ladder's foot, and `relocateStranded` re-checks
  people upstairs after a ladder is removed.
- **Missed: `handleInteract` requires the target to be on the player's level.** A ladder belongs to
  both its levels: the bottom spot on level L and the top spot on L + 1.
- LD exports **`levelLinks(index)`**: every stairs flight and ladder as
  `{ kind, id, fromLevel, toLevel, bottom, top }`. LU's routes consume it, so LU never needs to know
  ladder internals.

### What the player gets

- A **Loft ladder** in the Build tab: a 1 m wide wooden ladder against a wall of your house, under a
  gap left in your upper floor. It fits the one-drag 4x4 room, which a flight of stairs can't.
- Walk up to it and press E or tap it: you climb to the floor above in about 0.6 s. At the top, E or
  a tap on the ladder takes you down.
- Others see you climb and arrive at the right height.

### Scope

1. **Catalog** (`catalog.ts`, append): `ladder`.
   - Category `structure`; footprint 1 x 0.4 m; levels 0..maxLevel−1; solid on its own level
     (a thin collider against the wall); variants in the wood palette.
   - Appended to `HELPER_GROUND_STRUCTURE`, so helpers are refused and `helpers.test.ts` l.126
     stays true.
2. **`ladderRule(req, ctx)`** in `stairs.ts`, dispatched from ST's existing line in
   `validatePlacement`. Refusals have their own texts.
   - **Own pieces only:** the wall behind it, the floor it stands on (if any) and the landing above
     are the builder's.
   - **Against a wall:** its back edge lies on one of your wall-type pieces of the same storey.
   - **An opening above:** no piece at level + 1 covers the ladder's footprint widened by 0.3 m.
   - **A landing:** one of your floor tiles at level + 1 touches the opening on the ladder's front
     side, and its first 1 m is free of solid pieces. That is the top spot.
   - **Never in a doorway:** not in any doorway's gap or the metre inside it, and the 1 m in front of
     the ladder (the bottom spot) is walkable.
   - **Caps, rate limit, ban and build-ban** as for any piece.
   - **`BUILD_UPSTAIRS=0`:** refused ("Ladders are switched off").
3. **`levels.ts`** (append): `LadderPlacement`, `ladderSpots(l)` (`bottom` on level L, `top` on
   level L + 1). `stairs.ts`: `laddersOf(index)`, `levelLinks(index)`. Level worlds already turn
   floor edges into walls, so nobody upstairs walks into the opening (tested).
4. **Server.**
   - `building.interact` gets a ladder branch for `bp:` ladders. It checks:
     - the flag;
     - the player is on level L within reach of the bottom spot, or on L + 1 within reach of the top
       spot;
     - the destination spot is walkable on its level and free (no player within 0.5 m);
     - the interact rate limit.

     Then `ctx.teleport(sid, x, z, 'climb', level)`.
   - Forged requests, a missing landing or an occupied destination are refused with their reasons.
   - `handleInteract`: a ladder's level is L or L + 1.
   - `routeDownExists` counts a ladder's top spot as a way down from L + 1. `safeDropFor` offers a
     ladder's bottom spot before the doorway fallback. `relocateStranded` runs after every removal,
     including removing a ladder.
5. **Client.**
   - The ladder mesh (≤ 300 triangles; `case 'ladder'` in the `meshes2.ts` switch).
   - The prompt "Climb up" / "Climb down", targetable from both levels.
   - A 0.6 s climb tween for the local player on the `climb` teleport.
   - Remote players get the same tween on a `climb` correction/teleport: vertical first, then
     horizontal, never through the floor slab.
   - The cutaway follows the level (ST) unchanged.

### Scope out

Walking a ladder like a ramp; helper ladders; ladders on town buildings; tap routes through ladders
(LU).

### Hard constraints (each with a test)

1. **Server authority:** the level only changes through the server's ladder branch or `upstairsMove`.
   The client's claim is never trusted.
2. **Nobody trapped:**
   - removal of a ladder, a landing or the floor under someone is **never refused** because someone
     is upstairs;
   - after it, anyone without a way down is helped down (ladders and stairs both count);
   - Unstuck always works;
   - restart or reconnect resumes upstairs only when a way down (stairs **or** ladder) exists.
3. **Own pieces only;** helpers refused; caps apply.
4. **`BUILD_UPSTAIRS=0`:** placement and climbing refused; existing ladders render; everyone at
   level 0.
5. **Cycle 06 worlds load unchanged:** a new kind is appended, no migration, no stored piece
   changes. The ground movement fixtures (as re-recorded by MF) are unchanged by LD.

### Acceptance criteria

1. **`shared/test/ladderRule.test.ts`:**
   - ok in a 4x4 room with one upper tile left out, on flat ground and in a propped house;
   - refused with their texts: no opening; no landing; landing blocked; not against a wall; in a
     doorway or its inside metre; bottom spot blocked; someone else's wall or floor; a helper; flag
     off.
2. **`shared/test/ladderLinks.test.ts`:**
   - `levelLinks` lists stairs and ladders with correct spots at four rotations;
   - `routeDownExists` is true via a ladder only, and false after the ladder is removed;
   - `safeDropFor` gives the ladder's foot;
   - an upstairs player cannot walk into the opening (level world).
3. **`server/test/ladder.test.ts`:**
   - climb up and down;
   - refused when out of range, from the wrong level, with the destination occupied, forged ids, or
     the flag off;
   - the rate limit holds;
   - removing the ladder with B upstairs and no stairs → B helped down to the ladder's foot with the
     notice, and the removal succeeded;
   - with stairs present too → B stays upstairs;
   - restart with B upstairs and the ladder gone → resumes on the ground;
   - `ctx.teleport` without `level` still resets to 0 (existing tests unchanged).
4. Every existing test passes unchanged (`helpers.test.ts` l.126 holds with the appended kind). `npm
   test` and typecheck green. After rebasing on MF, the fixture tests pass unchanged.
5. **`npm run e2e:ladder`** (new, `LADDER_PORT` **2699**, desktop A + Pixel 7 touch B,
   `launchBrowser`, registered in `e2e-all.mjs`) passes twice in a row with **four checks**:
   1. A builds a 4x4 room with an upper floor missing one tile (staged through the server path) and
      places the ladder through the real build UI. B sees it.
   2. B (touch) taps the ladder and climbs. The server level is 1. A's snapshot shows B at the upper
      floor height (within 0.1 m), and B's remote `y` never dips below the lower floor during the
      climb.
   3. B climbs down by tap; level 0.
   4. B climbs up again; A removes the ladder; B is helped down (server level 0, walkable spot,
      notice). Zero console errors.
6. Screenshots (`docs/screenshots/ladder/`): the 4x4 loft room with its ladder, day and night,
   desktop and phone, plus the upstairs cutaway.
7. README: the Controls row and a "Loft ladder" paragraph. ARCHITECTURE: "Levels" with ladders and
   `levelLinks`.

### Regressions QA must watch

`e2e:stairs` (both modes), `e2e:build`, `e2e:build2`, `e2e:roomdrag`, `e2e:helpers`, `e2e:helpers2`,
`e2e:homes`, `e2e:built-interiors`, `e2e:interiors` (every interact still works with the level
check), `e2e-player`, one `e2e:all` with `BUILD_UPSTAIRS=0`.

---

## Brief LU — Living upstairs: sit upstairs, routes across flights and ladders, storey 2 seen (M)

### Verdict and changes

Approved with changes.
- **Seat exits are checked on the seat's own storey.** Today `pieceSeatInteractable` returns null
  for level ≠ 0, and `freeSeat` teleports to the exit, which resets to level 0. LU makes upstairs
  seats real, with exits validated in that level's world and stand-up through LD's
  level-aware teleport.
- **The occupied-seat rule, stated for upstairs.** It stays as on the ground:
  - removing a seat someone is sitting on is refused (`occupied`), as today and on the ground. The
    sitter can always stand, and a moderator's removal stands them up;
  - a **cascade** (for example a helper's chair on a floor the owner removes) stands the sitter up
    at the exit, as today. `relocateStranded` then helps them down if the exit has no way down or
    no floor.

  The orchestrator may rule on this; see "For the orchestrator".
- **Routes go through any mix of stairs and ladders**, using LD's `levelLinks`, capped at **3
  links**. A ladder link is crossed by walking to its spot and sending the normal climb interact,
  so the server stays authoritative.

### What the player gets

- Sit on a chair, stool, bench, sofa, armchair or bed upstairs. Others see you seated at the right
  height. Stand up onto the same floor.
- Tap a spot up to three storeys away (or the storey you're on): you walk there, up or down any
  stairs and ladders on the way.
- A three-storey house (flights 0 → 1 and 1 → 2) works in a real browser.

### Scope

1. **`seats.ts`.** `pieceSeatInteractable` accepts level ≥ 1 when upstairs is enabled.
   - Seat `height` stays relative to `groundHeight`, so seat refs (`bp:<id>#n`) and the seated
     rendering formula are unchanged.
   - The exit is chosen at the seat's level: the first of front / side / back candidates that is
     walkable in that level's world, on a floor, not over an opening or stairwell, and within the
     seat's room. If there is none, the seat is unsittable with "No room to stand up here".
   - Each seat carries its `level`.
2. **Server.**
   - `handleInteract`: the "Sitting upstairs comes later" refusal goes; a seat's level must equal
     the player's.
   - `building.interact`, seat branch: `sit` as today.
   - `freeSeat` (interactions): the exit teleport passes the seat's level
     (`ctx.teleport(..., level)`).
   - Stand-up by moving (SU's implicit stand in `handleMove`) also exits on the seat's level.
   - `BUILD_UPSTAIRS=0`: upstairs seats don't resolve (as stage 1).
3. **Client routes (`navigation.ts`).**
   - A tiny graph over `levelLinks(index)`: nodes = the links' spots on each level; edges = the
     per-storey NavGrid path lengths and the link itself.
   - A* from the current position and level to the tapped point and its level, at most 3 links.
   - The route is executed segment by segment: walk; on a flight keep walking; on a ladder send the
     climb interact and wait for the server's `climb` teleport (a 3 s timeout ends the route with
     "Couldn't get there").
   - Picking a tapped storey uses ST's floor picking.
4. **Rendering:** remote seated `y` upstairs is checked. Change `RemotePlayers.tsx` (seated branch
   only) only if the existing formula is off.

### Scope out

Helper stairs; the overlay, map and picking per storey beyond ST; routes over 3 links; town building
upstairs.

### Hard constraints (each with a test)

1. **Server authority:** sitting, standing and climbing are server-validated. The client's route
   only sends ordinary moves and interacts.
2. **Stand-up never lands in an opening, a stairwell or off a floor edge**, at all four rotations,
   for every seat kind.
3. **Nobody trapped:** a sitter whose seat or floor goes in a cascade is stood up, then helped down
   if stranded. Unstuck works while seated upstairs: it frees the seat and lands at the Town Square
   on level 0.
4. **Saved games stay valid:** the seat ref format is unchanged, and ground seats behave exactly as
   before (existing seat tests unchanged).
5. **The ground movement fixtures** (MF's) are unchanged by LU.

### Acceptance criteria

1. **`shared/test/upstairsSeats.test.ts`**, for every seat kind at four rotations:
   - position, y and exit are on the seat's storey floor;
   - an exit over an opening, a stairwell or an edge picks another candidate, or the seat becomes
     unsittable with its text;
   - ground seats are identical to before (a snapshot of every seat kind's interactable at level 0).
2. **`client/test/levelRoutes.test.ts`:**
   - routes 0 → 2 and 2 → 0 via two flights;
   - 0 → 1 via a ladder;
   - 0 → 2 via a flight then a ladder;
   - 3 links ok, a 4th refused;
   - unreachable targets give no route;
   - each segment is walkable in its level world.
3. **`server/test/upstairsSeats.test.ts`:**
   - sit upstairs from the same level → ok, and from another level → refused;
   - stand up (explicit and by moving) keeps the level, at the exit;
   - removing an occupied upstairs seat directly → `occupied`, the same as on the ground;
   - a cascade (a helper's chair on the owner's removed floor) stands the sitter up, then helps them
     down if stranded;
   - Unstuck while seated upstairs → Town Square, level 0, seat freed;
   - flag off → upstairs seats don't resolve.
4. Every existing test passes unchanged, apart from ST's "Sitting upstairs comes later" assertion,
   rewritten to the new behaviour. `npm test` and typecheck green.
5. **`npm run e2e:upstairs`** (new, `UPSTAIRS_PORT` **2698**, desktop A + Pixel 7 touch B,
   `launchBrowser`, registered in `e2e-all.mjs`) passes twice in a row with **five checks**:
   1. A three-storey house with flights 0 → 1 and 1 → 2 (staged through the server path).
      A walks up both flights with the keyboard; the server level is 2; B sees A at storey 2
      height.
   2. A taps a ground spot from storey 2 and arrives via both flights (server level 0, at the spot
      within 0.6 m).
   3. B (touch) taps a storey-1 spot from the ground and arrives.
   4. A sits on a storey-1 chair. B sees A seated at that height (within 0.1 m). A stands up on
      storey 1 (server level 1).
   5. Zero console errors.
6. Screenshots (`docs/screenshots/stairs/`): a storey-2 flight, a seated player upstairs seen from
   outside (cutaway), desktop and phone.
7. README: the "Stairs" paragraph updated (sitting upstairs, routes, the 3-link cap). ARCHITECTURE:
   "Levels" (seats and routes).

### Regressions QA must watch

`e2e:stairs`, `e2e:ladder`, `e2e:interiors` (indoor seats), `e2e:build2` (built chair on the
ground), `e2e:acceptance` (bench), `e2e:helpers2` (cascade), `e2e-player` (tap-to-move on the
ground unchanged), `e2e:phone`, one `e2e:all` with `BUILD_UPSTAIRS=0`.

---

## For the orchestrator to rule on

1. **The occupied-seat refusal, upstairs.** LU keeps the ground rule: an owner cannot remove their
   own chair while someone sits on it (sitters can always stand; moderators can remove). This is
   existing behaviour, so the briefs do not change it. A stricter reading of "removal never refused
   because someone is upstairs" would stand the sitter up instead. If the orchestrator prefers
   that, it is a one-branch change in LU (`building.remove`: stand up and continue), applied to
   ground and upstairs alike so there is one rule.
2. **MF's server fixtures.** If the server `moves-level0-room.json` or SU's `unseated-moves.json`
   changes rows **outside** the 1.5 m rule, MF stops and reports. The fix would be in the posts'
   placement, not the rule.

## Backlog after cycle 07 (unchanged order apart from these three)

C (pickups / hidden wall-in), E (steadier tests), F (Rotate on an L roof), G (Seed House),
H (finer culling), then stairs 2b part 2 (helper stairs; overlay, map and picking per storey),
clearable meadow nature, doors stage 1, helper roofs, T/U roofs and the legacy roof tile migration,
rain, a second land patch, the world-wide online count. **Needs the owner:** real-device readings
and a hosted database.
