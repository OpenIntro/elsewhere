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

### Ruling 3 (orchestrator, MF rework)

QA found the gate closed to click-to-move (1.1 m between the gateposts; the NavGrid needs a cell centre
0.5 m clear of each). The rework moves the gateposts 1.9 m apart and thins them to 0.18 m across the
trail, so they stay on already-protected ground. Moving a collider is not an addition, so clause 1 cannot
hold against MF's recording (`colliderCount` 431). Ruling: **a moved collider is re-recorded from the last
recording made before the collider existed** — here the e0c34b6 fixture files — with the script
unchanged. Clauses 1, 2, 3' and 4 then apply as written (they held: shared 10 direct ≤ 0.434 m, room 5
direct ≤ 0.386 m, unseated unchanged).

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

---

## Owner request: Brief JP — Jump (stage 1), M

> "We want to add that when you press the spacebar on desktop or when you double-tap the screen on
> mobile, it will cause the player to jump, and they can jump forward onto things."

Read against:
- the LD branch (`cycle7-brief-ld`, `a314ca6`): `levelLinks`, `ctx.teleport(…, level)`, the `climb`
  correction, ladder interactables;
- `shared/src/levels.ts` (`levelMove`), `shared/src/collision.ts`;
- `WorldRoom.handleMove` (seated branch, budget, `upstairsMove`);
- `client/src/player/input.ts` (Space today; tap slop 6 / 12 px, `TAP_MAX_MS` 650; `dblclick`
  prevented on the canvas);
- `LocalPlayer.tsx`, `interaction.ts`, `picking.ts`, `TouchControls.tsx`, `RemotePlayers.tsx`;
- the catalog heights in `shared/src/building/catalog.ts`.

### Decisions

**1. Space on desktop.** Today Space is "contextual: interact › stand up › wave"
(`input.ts` l.7/l.90). The owner's request takes it:
- **Space = jump** when standing.
- **Seated:** Space still stands you up (unchanged), so it never jumps out of a seat.
- **Interact stays on E** (and click / tap).
- **Wave moves to `G`** (free in every mode; the emote buttons remain).
- Ignored while a text field has focus (chat, signs, letters: `textInputFocused`), as today for all
  movement keys.
- **No jump in build mode** in stage 1: building keeps its keys, and a stray jump while placing is
  worse than none.

**2. Double-tap on touch.**
- **What counts.** Two taps on the **world canvas**, each a tap by today's definition (≤ 12 px slop,
  ≤ 650 ms press). The second starts ≤ 300 ms after the first ended, ≤ 40 px from it.
- **Fingers.** Only one world pointer may be down; the joystick is its own element and does **not**
  count. So a joystick thumb plus a right-thumb double-tap jumps.
- **The first tap** does exactly what it does today (tap-to-move starts at once, no delay). The
  second tap cancels that walk and **jumps toward the tapped point**. If the tapped point is on a
  standable top within reach, it aims to land there.
- **Taps that never count.** A tap that hits an interactable, a player, a keeper or any UI is never
  part of a double-tap: interacting and player cards are unchanged.
- **Build mode.** No touch jump (taps aim the ghost).
- **Gestures.** Two-finger gestures (pinch, twist) and drags (pan) are never taps, as today.
- **No jump button** in stage 1. It would be new HUD over the world (minimal UI), and the owner
  named the gesture; the joystick-plus-thumb case is covered above. QA reports whether a button is
  needed (stage 2).

**3. "Jump forward onto things" in stage 1.**

A jump is a short hop forward: up to **1.6 m** horizontally, apex at least 0.5 m and always 0.25 m
above the landing top, lasting 0.5-0.65 s. It **can land on the top of these player-built,
ground-storey pieces**, if the top is ≤ **1.0 m** above where you take off:

| Piece | Top height |
|---|---|
| Crate | 0.72 m |
| Chest | 0.58 m |
| Barrel | 0.9 m |
| Table | 0.78 m |
| Dining table | 0.76 m |
| Desk | 0.76 m |
| Kitchen counter | 0.92 m |
| Shop counter | 1.0 m |
| Dresser | 0.95 m |

This is catalog data, a `standTop` flag. A landing spot covered by a table-top piece (a lamp, a
plant, the record player) is not standable.

**Not standable**, on purpose:
- walls, half walls, fences, gates and pillars: they are boundaries, and standing on one is how you
  would cross it;
- seats (bench, stool, sofa, armchair, bed): they are for sitting;
- planters, roofs, stairs and ladders.

**Perched.** While on a top you can turn, emote, interact (2D range as on the ground) and move
within that top. Moving or jumping off it steps you down onto the walkable ground beside it. Walking
straight from one top to an adjacent one waits for stage 2; jump between them.

**4. Server authority.** A new `C2S.jump {seq, yaw}`, rate-limited (bucket 2, 1.5 per second).

The server refuses it when:
- the switch is off;
- the player is seated, climbing, on a flight or a ladder, or still in the air (`airUntil`).

The server computes the landing:
- **On a top:** along the facing direction from 0.6 m to 1.6 m, the first standable top within
  +1.0 m whose footprint (inset 0.05 m) contains the landing point, and the straight hop to it is
  clear of **every other collider** (`resolveMovement` in the ground world without that piece).
- **Otherwise on the ground:** a hop resolved by the same `resolveMovement` as walking, or by
  `levelMove` upstairs.

The distance **consumes the move budget** like walking (no speed gain). Moves that arrive while
airborne are not applied. The result is written as `x / z / y` with `anim: 'jump'` and `animSeq++`,
and a `jump` correction goes to the client when its prediction differs.

**5. Upstairs (level ≥ 1).** A hop only, resolved by `levelMove` (floor edges and stairwell and
ladder openings are walls). No perching upstairs in stage 1. No jumping on a flight or a ladder.

**6. A switch.** `PLAYER_JUMP` (default on; `0` / `false` turns it off). With it off the server
refuses jumps, and the client, told through `welcome.jump`, does nothing on Space or double-tap.

### What the player gets

- **Space** (desktop) or a **double-tap** (phone): your character crouches, hops forward in an arc
  and lands with a soft sound.
- **Onto things:** hop onto a crate, chest, barrel, table, desk, counter or dresser that someone
  built, and stand on it. Walk off the edge, or hop again, to get down.
- **Seen by everyone:** other players see the arc and see you standing on top.

### Hard constraints (each has a test)

1. **No crossing anything.** A jump never passes through a wall, fence, gate, closed room, the
   shore or the sea edge, a town building's wall, or a built house's walls. The hop is resolved by
   the same collision as walking, minus only the piece being landed on.
2. **No new way into or out of anything.** No standable piece is a boundary. A perched player who
   leaves a top lands outside its collider on walkable ground. If no such spot exists next to it,
   they stay perched (a correction), and Unstuck always works.
3. **Nobody is trapped and nobody is griefed.**
   - Removing a piece someone is standing on is **never refused**: they are put down on the nearest
     walkable ground (no fall, no damage).
   - "A solid piece over any player" still refuses placing on a perched player, because their
     position is in the list.
   - Upstairs, the existing "helped down" rule runs unchanged.
4. **No speed or teleport cheat.** A jump consumes the move budget. The rate limit holds. A forged
   yaw or a jump while airborne, seated, climbing or on a flight is refused. The server ignores any
   client-claimed landing.
5. **Ground walking unchanged.** With no jump and no perch, `handleMove` takes exactly today's path:
   MF's re-recorded movement fixtures (shared, server room, unseated) pass **unchanged**. The
   perched branch is a separate function.
6. **Back-compat.**
   - Saved positions are `x, z` only. A player saved while perched resumes on the ground through the
     existing `resumePosition` nearest-walkable rule (tested).
   - The protocol is additive (`C2S.jump`, the `'jump'` anim state, the `jump` correction reason,
     `welcome.jump`).
   - No migration.
7. **Inputs don't break.**
   - Tap-to-move, tap-to-interact, player cards, build-mode tap + Place, camera pan, pinch and twist
     behave exactly as before for single taps and gestures.
   - E still interacts. Space still stands you up from a seat.
   - Nothing fires while typing.

### Ownership (JP builds after LU merges and merges last)

| Where | JP owns | Goes second (or third) after |
|---|---|---|
| new `shared/src/jump.ts` | `planJump(…)` (pure landing rule), `perchMove(…)` (moves on a top), `standTopOf(piece)`, the constants | — |
| `shared/src/building/catalog.ts` | a `standTop: true` flag on the nine kinds above (no other field) | after LD's appended `ladder` |
| `shared/src/protocol.ts`, `shared/src/config.ts` | append `C2S.jump`, `'jump'` in `ANIM_STATES`, the `jump` correction reason, `welcome.jump`, `rateLimits.jump`, `CONFIG.jump` | after LD / LU appends |
| `server/src/rooms/WorldRoom.ts` | the `C2S.jump` registration and a new `handleJump`; in `handleMove`, one early branch into a new `handlePerchedMove` when the player is perched or airborne | after LU (which edits `handleMove`'s seated branch); JP adds a branch and does not touch LU's |
| `server/src/building/index.ts` | a new `dropPerched()` called next to `relocateStranded` after every committed removal | after LD |
| `server/src/env.ts`, `.env.example` | `PLAYER_JUMP` | — |
| `client/src/player/input.ts` | the Space → jump binding, `G` → wave, and double-tap detection in the pointer handlers | after LU, if LU's routes edit the tap handler: JP wraps the existing tap callback and does not change LU's route logic |
| `client/src/player/LocalPlayer.tsx` | jump prediction (the shared `planJump`), the arc and the perched state | after LD's climb tween |
| `client/src/game/RemotePlayers.tsx` | the jump arc branch (keyed by `anim 'jump'` + `animSeq`; the synced `y` is the landing) | after LD (climb) and LU (seated); a separate branch |
| `client/src/characters/` (procedural rig) | the jump pose (crouch, stretch, tuck); no new art | — |
| `client/src/audio/sfx.ts` | `jump` / `land` procedural recipes | — |
| new tests and `scripts/e2e-jump.mjs` | all | — |

**JP may not touch:** `seats.ts`, `navigation.ts` / `pathfinding.ts` (LU), the ladder and stairs
functions (LD / ST), `validate.ts`, `BuildUi.tsx`, `actions.ts`.

**Existing e2e scripts that press Space to interact:** none found at `e0c34b6` (`scripts/*.mjs`).
If LD or LU added one, JP changes that keypress to `E` with the check unchanged.

### Scope out (stage 2 or later)

- **World props:** town crates and barrels, benches, the fountain rim, rocks, dock posts. Statics
  have no top-height data yet.
- **More perching:** walking from one top to an adjacent one, and perching upstairs.
- **Jumping in build mode.**
- **A jump button.**
- **Moves in the air:** double jumps, jumping while running for extra distance, fall damage.

### Acceptance criteria

1. **`shared/test/jump.test.ts`** (pure `planJump` / `perchMove`), at four facings:
   - landing:
     - lands on each standable kind within 1.6 m and +1.0 m;
     - not on a top > 1.0 m above the takeoff;
     - not on a spot covered by a table lamp;
     - not on any non-standable kind (wall, half wall, fence, gate, pillar, bench, sofa, bed,
       planter);
   - no crossing:
     - a jump at a wall, fence, half wall or gate ends this side of it, as a walk would;
     - a jump toward a crate behind a fence does not land on it;
     - at the shore, it ends where walking would;
   - perched moves:
     - a move within the top stays perched;
     - a move off the edge lands outside the piece's collider on walkable ground;
     - off an edge against a wall, it stays perched;
   - upstairs: a hop at a floor edge, a stairwell or a ladder opening is stopped like a walk.
2. **`shared/test/jumpFixture.test.ts`:** 500 seeded jumps in a fixture yard (crates, tables,
   barrels, walls, fences, a house) and the town, recorded at JP's commit as the jump golden
   (`fixtures/jumps.json`, re-recorded only by the cycle 07 procedure). The ground fixtures from MF
   pass unchanged.
3. **`server/test/jump.test.ts`:**
   - Space-equivalent `C2S.jump`: lands on a crate (server `y` = 0.72 + ground) and steps off;
   - refused: seated, airborne, on a flight or a ladder, flag off, over the rate limit;
   - a forged yaw toward a wall gives no crossing;
   - the move budget is consumed: 10 jumps in a row are not faster than running;
   - removing the crate under a perched player puts them on walkable ground, and the removal
     succeeds;
   - placing a crate onto a perched player is refused;
   - restart with a player saved while perched resumes on the ground;
   - Unstuck while perched → the Town Square.
4. **`client/test/jumpInput.test.ts`** (pure input logic):
   - double-tap windows: 300 ms / 40 px yes; 350 ms no; 60 px no;
   - not counted: a tap on an interactable or a player, two pointers on the canvas (but joystick +
     canvas yes), build mode;
   - Space while typing does nothing; Space seated stands up; E interacts; G waves.
5. `npm test` and typecheck are green. Every existing test passes unchanged, except tests that
   asserted Space's old contextual interact, rewritten to E.
6. **`npm run e2e:jump`** (new, `JUMP_PORT` **2700**, desktop A + Pixel 7 touch B, `launchBrowser`;
   registered in `e2e-all.mjs`) passes twice in a row with **five checks**:
   1. A presses Space on open ground. The server shows a hop, and B's snapshot shows A's arc (`y`
      rises above the ground and returns) and the jump anim.
   2. A, facing a built crate 1 m away, presses Space and lands on it: the server `y` is the crate
      top, and B sees A on top. A walks off the edge and is back on the ground.
   3. B (phone) double-taps toward a table. The first tap starts a walk, the second jumps, and B
      lands on the table. A single tap afterwards still walks, and a tap on a bench still sits.
   4. A, facing a built wall 0.5 m away, presses Space. The server position stays on A's side
      (refused crossing).
   5. Zero console errors on both pages.
7. **Screenshots** (`docs/screenshots/jump/`): mid-arc and perched on a crate, desktop and phone.
8. **Docs.**
   - README: Controls rows (Space = jump, G = wave, double-tap = jump, E = interact), a short "Jump"
     paragraph with the standable list, the `PLAYER_JUMP` env row.
   - `.env.example`.
   - ARCHITECTURE: "Jump", with the rule, the perched branch and the fixture.

### Regressions QA must watch

| What | Where |
|---|---|
| Ground movement and tap-to-move (the fixtures; jitter-free walking) | `e2e-player`, the load test (40 clients, 0 corrections) |
| Interact without Space, standing up with Space, wave on G | `e2e:acceptance`, `e2e:interiors`, `e2e:activities`, `e2e-ui` |
| Phone gestures: tap, pinch, twist, pan, joystick, build tap + Place | `e2e:phone`, `e2e:camera`, `e2e:build2`, `e2e:drag`, `e2e:roomdrag` |
| Upstairs, stairs and ladders unaffected | `e2e:stairs`, `e2e:ladder`, `e2e:upstairs` |
| Removal under perched players; homes; helpers | `e2e:build`, `e2e:homes`, `e2e:helpers2` |
| Switch off | one `e2e:all` with `PLAYER_JUMP=0` |

### Merge order (cycle 07, updated)

**MF → LD → LU → JP.** JP branches from the commit where LU has merged; it rebases if QA fixes land
first.

### For the orchestrator to rule on

1. **Space no longer interacts.** It was "interact › stand up › wave". JP makes it "stand up if
   seated, else jump", with E for interact and G for wave. This changes a documented control. The
   alternative, "interact if something is highlighted, else jump", would make jumping unreliable
   anywhere near a bench, mailbox or keeper, so it is not recommended.
2. **No jump button on phones in stage 1.** Recommended for minimal UI; revisit with QA's phone
   notes.
3. **Stage 1 stands on player-built pieces only.** Town props wait for stage 2. Players will try the
   store's crates.

---

## Owner request: Brief ML — "You have a letter" (S)

> "When a user has mail in the posthouse, should it show them that they have mail somehow?"

Yes. Today the only signal is the Home panel line "N letters waiting at the Post House". It is fed
by `S2C.lettersWaiting {count, receiving}`, which the server sends only to the recipient's own
sessions: at join (`server/src/letters/index.ts` `onPlayerJoin`) and after every change
(`pushWaiting`: arrival, read, delete). Nothing on the map says where the Post House is.

**That message is enough, so ML adds no server data, no protocol and no migration.** Everything is
derived on the recipient's own client from `useLettersStore` (`client/src/net/letters.ts`).

### What the player gets

1. **A note when a letter arrives.** When your unread count goes **up** (a letter arrives while
   you play), or is above 0 on the first sync after joining, one toast through the existing toast
   queue:
   - "You have a letter waiting at the Post House", or, if you have a home,
     "…at the Post House or your letterbox";
   - with a **Show me** action that opens the map.

   It fires once per increase and never when the count goes down. It is quiet: the existing sound
   for a gentle notice, or none.
2. **A badge** on the HUD **Home** button (`nav-home`) showing the unread count. It reuses the
   existing `nav__badge` style the chat button uses for unread messages. It goes as soon as the
   count is 0.
3. **The map.**
   - The Post House is always labelled "Post House" (today it is an unlabelled building).
   - While you have unread letters, a small envelope marker sits on the Post House, and on **your
     own** home if you have one. Your own home is drawn for you even when it is not pinned: the pin
     choice is about others seeing it, so it is never shown to anyone else.
4. **Your own letterbox flag** (in-world, cheap). Every home's letterbox shows its flag **down**.
   On **your** letterbox only, and only on your screen, the flag is up while you have unread
   letters. Others always see flags down, so nobody can learn from the world that you have mail.

### Hard constraints (each has a test)

1. **Recipient-only.**
   - Every signal is computed on the recipient's own client from their own `lettersWaiting`.
   - Nothing is broadcast, and no other player's view changes (flags stay down for everyone else).
   - No read receipts, no delivered or online signal to senders: the server is unchanged.
2. **Cleared when read** at the Post House pigeonholes or the home letterbox, and on delete. The
   server's next `lettersWaiting` sets the count, and the badge, marker and flag follow within one
   message.
3. **"Receive letters" off.** No toast. The badge, marker and flag still reflect letters already in
   your pigeonhole (they're yours). **Blocks:** the count already excludes blocked senders (server
   `visibleInbox`).
4. **Phones.** The toast uses the existing toast area. It never covers the joystick, the round
   action button, the camera buttons or the helpers `InviteToast`: if both are due, the letter note
   waits until the invite is answered or dismissed. Checked by `elementFromPoint` at 390 x 844 and
   844 x 390.
5. **Nothing outside the game:** no browser notifications, no sound beyond the existing gentle-notice
   cue, no email.

### Ownership (buildable now, in its own worktree from `ea6baa8`)

| File | ML owns |
|---|---|
| new `client/src/ui/letterNotice.ts` | the pure rule `noticeFor(prev, next, { hasHome, inviteShowing })` (toast or none), and the store subscription that posts it |
| `client/src/ui/Hud.tsx` | the Home nav badge (one count source, same badge component) |
| `client/src/ui/panels/MapPanel.tsx` | the Post House label, the envelope markers, your own home drawn for you |
| `client/src/build/HomeDoor.tsx` | flag-down geometry for all letterboxes, plus one small flag-up mesh at your own letterbox while you have unread letters |
| `client/src/ui/ui.css` / `letters.css` | marker and badge styles (new rules only) |
| new `client/test/letterNotice.test.ts` | — |
| `scripts/e2e-homedoor.mjs` | **two checks appended** at the end; no existing check changed |

**Not touched:**
- `client/src/net/letters.ts` (read only), the server, `shared/`;
- `scripts/e2e-posthouse.mjs` and the picking/approach code (branch `fix-indoor-click`);
- everything MF, LD, LU and JP own (meadow, fixtures, water; building and ladder; seats and routes;
  input, `LocalPlayer`, `RemotePlayers`, `WorldRoom`).

**Order.** ML can build in parallel with all of them and merge at any point once its own checks are
green. It rebases if `HomeDoor.tsx` or `MapPanel.tsx` changed meanwhile (nobody else is scheduled to
touch them).

### Scope out

Notifications outside the game; a mail sound of its own; per-letter previews in the toast (the
sender's name or text would show on a shared screen); a glow on the Post House pigeonholes (static
merged geometry; the map marker covers it).

### Acceptance criteria

1. **`client/test/letterNotice.test.ts`:**
   - toast on 0 → 1 and on 1 → 2, none on 2 → 1 or 1 → 0;
   - a toast on the first sync with count > 0, none on the first sync with 0;
   - none while `receiving` is false;
   - the text with and without a home;
   - deferred while an invite toast shows, then posted once;
   - the badge count equals `waiting`;
   - the map markers are present only when `waiting > 0`, on the Post House and on the viewer's own
     home only.
2. `npm test` and typecheck are green, with every existing test unchanged.
3. **Two checks appended to `e2e:homedoor`** (desktop A + Pixel 7 touch B, existing port 2678). The
   whole suite passes twice in a row.
   1. B writes to A (A has a home):
      - A gets the toast once;
      - A's `nav-home` badge reads 1, and A's map shows the Post House label and markers on the
        Post House and A's home;
      - A's own letterbox flag is up in A's snapshot;
      - **B's** view of A's letterbox has the flag down, and B's map shows no marker for A.
   2. A writes to B (phone, no home):
      - B's toast doesn't cover the joystick, the action button or the camera buttons
        (`elementFromPoint` at each control's centre);
      - B reads at the Post House pigeonholes;
      - B's badge and markers clear within 2 s;
      - zero console errors.
4. Screenshots (`docs/screenshots/letters/`): the toast, the badge and the map marker, desktop and
   phone.
5. README: one sentence under Letters ("When a letter arrives you get a note, a badge on Home and a
   mark on the map; only you see them").

### Regressions QA must watch

`e2e:homedoor`, `e2e:posthouse` (with the `fix-indoor-click` check), `e2e:homes` (map pins
unchanged for others), `e2e:phone` (HUD layout), `e2e:helpers` (`InviteToast` together with the
letter note).

---

## Owner request: Brief MN — A menu board for your shop, and ordering from it (M)

> "When building, we would like the option to add a menu that lists items and prices."
>
> Follow-up: "And I would like to make it so that if there is a menu, when somebody goes into the
> shop, they can order from the menu."

### What exists today (checked at `9a601db`)

- **Player-written text on pieces.** `PIECES[kind].text` / `textMax` (`shared/src/building/catalog.ts`
  l.135-140): the signpost (40 characters) and the name board, hanging sign and plaque (24 / 18).
  - Stored in `build_pieces.text`, sent to every client in the build snapshot, and rendered as
    canvas textures (`BuildLayer.tsx` `signTexture` / `nameTexture`).
  - **Placing** (`server/src/building/index.ts` l.626-635) and **Edit words** (`editText` l.790):
    `sanitizeText`, a length cap, refused while chat-muted, `filterText`, the per-profile `build`
    rate limit, refused while banned or build-banned, owner-only edit.
  - **Report** (with the text as evidence) and **admin removal**
    (`GET/DELETE /api/admin/build/pieces`) already cover every text piece.
- **The keeper's "order a drink"** (`server/src/activities/index.ts` `orderDrink` l.416-438) is the
  model:
  - range + same space (`inReach`), "hands full" unless you hold a drink, a 20 s per-profile
    cooldown, then `p.held = <cup item>`;
  - a per-session drink state (`sips`, `until`) with `sip` / `finishDrink` and expiry in the tick;
  - a one-shot `activityEvent` (`cup`) to players nearby (a sound plus the cup appearing in hand,
    with no text);
  - a result line to the orderer;
  - the client `DrinkChip` ("Sip your …").

  Held items are synced as an `ItemId` (`PlayerState.held`), so everyone sees the cup in hand.
- **No currency and no prices anywhere.** D4 (cycle 02): no currency for now; drinks and
  curiosities are "on the house, for now".

### Committee calls (reversible; the owner can change any of them)

1. **Two pieces, one menu format.**
   - **Menu board:** a chalkboard in a painted frame that mounts on a wall face, like a picture. It
     can go on any storey, one per height band per face.
   - **A-frame menu:** a standing chalkboard on open buildable land or a floor, like a signpost
     (solid, small).
2. **Content.**
   - An optional **title** (≤ 24 characters).
   - **1 to 8 lines**, each an **item** (≤ 24 characters, required), a **price** (≤ 8 characters,
     optional, free display text such as "2", "3 shells", "free") and a **serving**: a *cup* or a
     *parcel* (default parcel). The serving is what you hold when you order it.
3. **Orders are free, prices are for show.** There is no currency and MN adds none. Ordering hands
   you the item at no cost, and nobody's balance changes because there is none.
   - The read panel's footer: *"Orders are free — prices are for show. There is no money in
     Elsewhere."*
   - **Charging real prices would need a currency. That is the owner's decision (D4) and is not
     started here.**
4. **"In the shop."** A menu takes orders only when it stands **inside a built room** of its
   builder's own pieces: the owner-only room rule homes use (`shared/src/homes.ts`, the room found
   by `enclosureAt` over one owner's pieces, roofed or walled).
   - A wall board counts on the room side of its wall.
   - To order you must be **inside that same room** (its rect parts + 0.3 m), **on the board's
     storey**, and within **6 m** of the board.
   - A menu outside any room (an A-frame on open land, a board on an outside wall) is **for reading
     only**. Its panel says "Put this menu inside your shop to take orders."
   - The room need not be a home; it can be any room you built.
   - Town buildings' keepers keep their own counters, unchanged.
5. **Self-service, any time.** The board's builder need not be present, as there are no opening
   hours for player shops (a keeper's café has hours). The result reads "You take a Fig cake from
   Ivy's menu." It never pretends someone served you.
6. **Who edits:** the builder only, like every sign. Helpers may hang a menu board on the owner's
   wall (a mount), and its orders count on the helper's menu. The host can always remove it but not
   edit it.
7. **What the shop owner sees.**
   - In their own read panel, a tally per line for **today** (world-day): "Fig cake ×3".
   - When online, a gentle note at most once a minute per menu: "2 orders from your menu" (counts
     only, no names).
   - Nothing about orders goes to anyone else, the Gazette or World Memory.

### What ordering is (exact reuse and new)

- **Reused from the café order:**
  - the held-item mechanics: `p.held`, a per-session state with uses and `until`, the "use" action
    and expiry in the activities tick, finishing;
  - "hands full" and the per-profile cooldown pattern (`onCooldown`);
  - the one-shot `activityEvent` to nearby players (sound and the object in hand, **no text**);
  - the result line to the orderer;
  - the client chip.
- **New:**
  - **Two held items** appended to `ItemId` / `ITEMS`: `order_cup` (shape `cup`) and `order_parcel`
    (shape `trinket`, a little wrapped parcel). They are held only and never collected. Existing
    shapes are used, so there is no new art dependency.
  - **The ordered item's name** (player text, already filtered when the menu was stored) appears in
    **only two places**, both private:
    - the orderer's own result line and chip ("Enjoy your fig cake");
    - the shop owner's own tally.

    It is never broadcast, never in chat, bubbles, the Gazette or World Memory. Others nearby see the
    cup or parcel in hand (the synced `held`) and hear the sound, as with a café drink. Report
    already covers the menu text, so every place a name can appear is covered by the menu's
    existing report path.
  - **Messages** (protocol append):
    - `C2S.menuOrder {pieceId, line, rev}`, where `rev` is a short hash of the stored menu text the
      client read;
    - `S2C.menuResult` (to the orderer);
    - `S2C.menuTally` (to the board's builder only: a refresh of today's counts, plus the
      once-a-minute note).
  - **`activities.serveTreat(ctx, sid, item, label)`**, a new exported function in the activities
    service, gives the held item through the drink machinery. The building service calls it after
    validating the order.

### Safety

1. **Server validation** of an order, in order:
   - the piece exists and is a menu → else "That menu is gone.";
   - `rev` equals the stored text's hash → else "The menu just changed — have another look.";
   - `line` is an integer index into the stored, server-parsed menu;
   - the board is inside a room of its builder;
   - the orderer is inside that room, on its storey, within 6 m;
   - not in a block relation with the builder either way → the neutral "This menu isn't taking your
     order.";
   - hands free (or holding a drink or order item);
   - per-profile cooldown 20 s (`CONFIG.building.menu.orderCooldownMs`);
   - per-orderer per-menu limit 10 per world-day;
   - per-menu limit 300 per world-day;
   - the `activity` rate limit.
2. **Server authority:** the client never sends a name or price. The server takes them from its
   stored menu.
3. **No spam surface:**
   - orders produce no text on anyone else's screen;
   - the owner's note is rate-limited to one a minute per menu, with counts only;
   - muted players may order (it writes nothing); banned players cannot be online;
   - writing a menu keeps every sign rule (filter, mute, ban / build-ban, rate limit, report, admin
     removal).
4. **Edited or removed mid-order:** a stale `rev` is refused (above), and a removed piece answers
   "That menu is gone." An order already in hand stays until used up, like a café drink. Removing
   the board deletes its tally keys.
5. **No private data to clients:** the tally goes only to the builder's sessions, as counts per
   line.
6. **No fabricated activity:** only real players' accepted orders count. There are no simulated
   orders, and tallies start at 0 each world-day.

### Storage

- **The menu:** the existing `build_pieces.text` column, as a compact JSON string
  `{"t":"…","l":[["item","price","p"|"c"],…]}`. It is ≤ about 350 characters by the caps, and the
  server stores only its own re-encoding. `BuildPlacePayload.text` / `BuildEditTextPayload.text`
  already carry a string.
- **Tallies:** the existing world kv (`persistence.forWorld`), keys
  `menu:tally:<pieceId>:<worldDay>`, holding a count per line. A tally is persisted across
  restarts, shown for the current world-day only, and older days are pruned on the day roll. The
  keys are deleted when the piece is removed, including cascades and admin removal.
- **No migration** (#8 stays free). Saved games are untouched: new kinds and items are appended,
  and old clients of the same deploy are not a concern.

### Hard constraints (each has a test)

1. **No economy.** No balance, cost or deduction anywhere. The panel footer is always shown, and an
   order never changes any profile field except the held item and a `stats.orders` counter. Tested
   across a full order.
2. **Server authority.**
   - The stored menu is the server's re-encoding.
   - The line index, `rev`, room, storey and distance are all checked server-side.
   - Forged `pieceId`, `line` or `rev`, and orders from outside the room, another storey or beyond
     6 m, are refused.
3. **Item names stay private.** After an order, no message to a third client (nearby or not)
   contains the item name. Asserted on every message sent in the server test.
4. **Moderation parity with signs** for the menu text, and the neutral refusal for blocks.
5. **Limits:** the cooldown, per-orderer and per-menu daily caps, and the rate limit, each tested.
6. **Compatibility:**
   - no migration;
   - existing signs and their text unchanged;
   - the café drink flow unchanged (its tests pass unchanged);
   - `held` drink items unaffected.
7. **Untouched:** movement fixtures, meadow files, stairs, ladder and seat rules; `validatePlacement`
   gets no edit (the new kinds are ordinary mount / solid pieces).

### Ownership and order

| File | MN owns |
|---|---|
| `shared/src/building/catalog.ts` | append `menu_board`, `menu_aframe` and the optional `textFormat` field |
| new `shared/src/building/menu.ts` (+ barrel export) | `parseMenu`, `encodeMenu`, `validateMenu`, `menuRev`, `pieceMenuInteractable`, `menuRoomOf` (via `homes.ts`'s owner-only room helper, read only) |
| `shared/src/world/items.ts` | append `order_cup`, `order_parcel` |
| `shared/src/activities.ts` | append `isTreatItem` (drinks + order items); `isDrinkItem` unchanged |
| `shared/src/config.ts`, `shared/src/protocol.ts` | append `CONFIG.building.menu` (caps, cooldown, daily caps), `C2S.menuOrder`, `S2C.menuResult`, `S2C.menuTally` |
| `server/src/building/index.ts` | new `cleanMenu()`, its calls in the place text block and `editText`, new `orderFromMenu()` + message registration, the tally keys' cleanup in the removal path (a new call next to the existing post-removal hooks), one resolver line |
| `server/src/activities/index.ts` | new exported `serveTreat()`, and `sip` / tick accepting treat items (`isTreatItem`) |
| `client/src/build/BuildUi.tsx` | mount `MenuEditor` where the sign text input is and on **Edit words** |
| new `client/src/build/MenuEditor.tsx`, `client/src/ui/panels/MenuPanel.tsx` (+ the panel switch line), `client/src/net/menu.ts` | all |
| `client/src/activities/Panels.tsx` `DrinkChip` | accept treat items, with the label from the order result |
| `client/src/build/BuildLayer.tsx` | new `menuTexture` and its use |
| `client/src/build/meshes2.ts` (`case` lines) + new `client/src/build/menuMesh.ts` | — |
| `client/src/build/sync.ts` | one resolver line |
| new tests, `scripts/e2e-menu.mjs`, README, ARCHITECTURE | all |

**Must not touch:** `shared/test/fixtures/*`, the meadow files, `levels.ts`, `stairs.ts`,
`seats.ts`, `validate.ts`, `WorldRoom.ts` (its existing message routing is not edited; MN registers
its message from the building service's hook), the input, `LocalPlayer` and `RemotePlayers` (JP),
and letters (ML).

**Order:** MN shares `catalog.ts`, `config.ts`, `protocol.ts` and `server/src/building/index.ts`
with JP (different entries and functions), so it **builds after JP merges**, from that commit.

### Scope out

- Real prices, currency, a till, trading, receipts.
- Orders when the builder is away being "closed": no opening hours.
- Food or drink effects.
- Images or emoji on boards; per-line colours or fonts.
- Ordering at town keepers from player menus.
- Delivery to another room.
- More than 8 lines.

### Acceptance criteria

1. **`shared/test/menu.test.ts`:**
   - `encodeMenu(parseMenu(x))` round-trips;
   - malformed JSON or extra keys → null;
   - each cap ±1;
   - 0 lines → refused, 8 lines ok, 9 lines refused;
   - an empty price ok; the serving defaults to parcel;
   - `menuRev` changes on any edit;
   - `menuRoomOf`: a board on the inside of the builder's room → that room; on an outside wall or on
     open land → null; a room partly of someone else's walls → null;
   - existing sign kinds unchanged.
2. **`server/test/menu.test.ts`**, writing:
   - the stored text is the server's re-encoding;
   - each field is filtered;
   - HTML comes back as text;
   - over-long, empty or 9-line menus are refused with the field named;
   - muted, banned or build-banned writers are refused;
   - rate limit;
   - Edit words by a non-builder → `not_owner`;
   - Report evidence holds the decoded menu;
   - admin removal deletes the piece and its tally keys;
   - restart keeps the menu;
   - a late joiner gets it.
3. **`server/test/menuOrder.test.ts`**, ordering:
   - inside the room, same storey, ≤ 6 m → the orderer holds the right `order_*` item, and the
     result names the line's item;
   - refused, each with its text: outside the room, another storey, > 6 m, a menu outside any room,
     a stale `rev`, a removed menu, a forged `line`, hands full, cooldown, per-orderer and per-menu
     caps, the rate limit;
   - a block either way → the neutral text;
   - the builder's tally counts only accepted orders and resets on the world-day;
   - the note to the builder is at most one a minute;
   - **no message to a third session contains the item name**;
   - no profile field changes but `held` and `stats.orders`;
   - the existing café drink tests pass unchanged.
4. `npm test` and typecheck are green. Every existing test passes unchanged.
5. **`npm run e2e:menu`** (new, `MENU_PORT` **2701**, desktop A shop builder + Pixel 7 touch B
   customer, `launchBrowser`, registered in `e2e-all.mjs`) passes twice in a row with **five
   checks**:
   1. A's 4x4 room (walls and doorway staged through the server path). A places a menu board on an
      inside wall through the real build UI: a title and 3 lines (one cup, two parcels, one without
      a price). B sees the chalk board.
   2. B (touch), standing **outside** the doorway, taps the board: the panel reads, with the footer.
      Tapping a line is refused with "Step inside the shop to order."
   3. B walks in and orders a line. B's server `held` is the `order_*` item and B's chip names it.
      A sees B holding the cup / parcel. A's panel tally shows ×1, and A got the note. No item text
      appears in A's chat or bubbles.
   4. A edits the menu (**Edit words**). B's next order from the old panel is refused with "The
      menu just changed". After reopening, B orders again (after the cooldown) and it succeeds.
   5. B reports the menu (the server records the decoded menu); zero console errors on both pages.
6. Screenshots (`docs/screenshots/menu/`):
   - the board inside a shop and the A-frame, by day and night;
   - the read panel with order buttons (desktop and phone);
   - a customer holding an order;
   - the owner's tally;
   - the editor.
7. README:
   - "Menu boards and orders" under Player building: the content limits, "orders are free; prices
     are for show", "there is no money in Elsewhere", the in-the-shop rule;
   - the Testing row;
   - the limitations line "No currency exists; charging prices would need one (owner decision)".

   ARCHITECTURE: the menu text format, the order flow and the tally keys.

### Regressions QA must watch

`e2e:activities` (café drinks, the drink chip), `e2e:build`, `e2e:build2` (signs, mounts,
**Edit words**), `e2e:helpers` (a helper's mount), `e2e:combined` (HTML in a sign shown as text),
`e2e-ui` (reports), `e2e:jump` (catalog and protocol after JP), `e2e:homes` (the room rule read
from homes).
