# Cycle 05 — Ideas committee proposals (short update; last requested cycle)

Date: 2026-11-28. A read-only pass: no builds, tests, servers, browsers or git commands (integration
and QA are running). Sources: `cycle-04-proposals.md`, `cycle-04-decisions.md` (helpers' binding
rules, cycle 05 list rulings), `backlog.md`, README, and the code named per proposal (notably
`shared/src/world/terrain.ts`).

**This is the last cycle the owner asked for.** The committee therefore favours things that close
loops and leave the world feeling finished over things that open new half-built systems. The Seed
House and garden plots, stairs, doors and rain go to the "after cycle 05" list rather than starting
here as stage 1s.

## What changed, and what we learned

- **Cycle 04 built:**
  - per-kind margins (G);
  - the buildable overlay (O);
  - the stand-up fix (SU);
  - drag to build, Line and Area modes, 16 per drag (D);
  - the letterbox and guest book by the home door, plus write-from-player-card (HD).
- **The committee's margin estimate was wrong.** G measured **+2.8% buildable land (64.3% → 66.1%)**
  against our guessed 8-12%. Margins are not where the land is: the island is simply full. Real room
  has to come from **new land**.
- **Drag is not yet "easy" for rooms.** A 4x4 room is still about 5 drags: there is no wall-outline
  drag. On a slope, a floorless propped house still walks on the bare slope (backlog).
- **Helpers come first, on the vetter's binding rules** (cycle 04 decisions):
  - the owner's removal takes helper pieces resting on it, whatever the home status;
  - migration #7 adds `build_pieces.host_profile_id`;
  - stage 1 has no helper roofs and no helper ground pieces on houses with stone foundations.
- **Stairs engine moves to cycle 06, with doors after it.**

## Cycle 05 slate (recommended priority order)

| # | Name | Type | Size | Server/shared change | Browser |
|---|---|---|---|---|---|
| 1 | Cove Meadow: new land to build on (stage 1) | new feature | M | shared terrain + world data | new `e2e-meadow.mjs` (4 checks) |
| 2 | Help build my home, stage 1 (helpers) | new feature | M | yes, migration #7 | new `e2e-helpers.mjs` (5 checks) |
| 3 | Room drag and "Floor this room" | update | S-M | none (client only) | 3 checks added to `e2e-drag.mjs` |
| 4 | Joined L roofs | update | M | roof functions in `building.ts` | 1 check added to `e2e-roofs.mjs` |
| 5 | Workshop finale: glaze colours | new feature | M | yes (variant lock), no migration | 2 checks added to `e2e-activities.mjs` |
| 6 | Finishing pass: calmer overlay, kinder plinths, the fire ring, cleared trees on the map | update | S-M | none (client only) | none (unit + screenshots) |

The mix is 3 new features and 3 updates. #6 is the finished-feeling polish item.

### File-by-proposal map (isolated worktrees, merged afterwards)

"W" = owns the file. "F:" = owns only the named function(s) or section in a shared file; others
must not edit them. "A" = append-only (new entries at the end; no edits to existing lines).

| File / area | 1 Meadow | 2 Helpers | 3 Room drag | 4 L roofs | 5 Glaze | 6 Finishing |
|---|---|---|---|---|---|---|
| `shared/src/world/terrain.ts` | W | | | | | |
| new `shared/src/world/meadow.ts` | W | | | | | |
| `shared/src/world/locations.ts`, `paths.ts`, `interactables.ts` (one sign) | A | | | | | |
| `shared/src/world/nature.ts` | read-only (must not change) | | | | | |
| `client/src/world/Terrain.tsx` | F: ground colour / sand sampler | | | | | F: baked shade under cleared trees |
| `client/src/world/Nature.tsx` | F: grass-tuft placement test | | | | | |
| `client/src/audio/surface.ts`, `ambienceMix.ts` | W | | | | | |
| `shared/src/building.ts` | | F: `supportsOf`, removal/cascade, support checks in `validatePlacement`, refusal texts for helpers | | F: `RoofParams`, `parseRoofParams`, roof span/outline detection, `roofEdgesSupported` | F: one early-return variant-lock check at the top of `validatePlacement`; `PieceDef` variant flag | |
| new `shared/src/helpers.ts` | | W | | | | |
| `server/src/building/index.ts` | | F: place/remove/cascade checks | | | F: new `setUnlocked()` + unlocked set in the snapshot first chunk | |
| `server/src/building/repository.ts`, `server/src/persistence/migrations.ts` | | W (#7: `home_helpers`, `build_pieces.host_profile_id`) | | | | |
| `server/src/homes/index.ts` | | A: register `helpers.ts` | | | | |
| new `server/src/homes/helpers.ts`, `client/src/ui/panels/HomeHelpers.tsx` | | W | | | | |
| `client/src/ui/panels/SimplePanels.tsx` (`HomePanel`) | | A: mount `HomeHelpers` | | | | |
| `client/src/build/BuildUi.tsx` | | F: selection card ("added by", owner Remove) | F: mode toggle (Room) + status-strip "Floor this room" | | F: style swatch (locked state) | |
| `client/src/build/dragPlan.ts`, `dragQueue.ts`, `dragGhosts.ts` | | | W | | | |
| `client/src/build/actions.ts` | | F: remove flow for others' pieces | F: drag/queue entry points | F: roof-tool aim (`roofAim*`) | | |
| `client/src/build/meshes2.ts` | | | | W | | |
| `client/src/build/BuildableOverlay.tsx`, `Foundations.tsx` | | | | | | W |
| `client/src/activities/Outdoor.tsx` (`PROJECT_SITES.fireRing`) | | | | | | F: the fire-ring site |
| `client/src/ui/panels/MapPanel.tsx` | (none: outline comes from `islandOutline`) | | | | | F: cleared-tree marks |
| `shared/src/activities.ts` | | | | | A: `PROJECTS` (project 7 + `unlocks`) | |
| `server/src/activities/index.ts`, `server/src/env.ts` | | | | | W (profile-age rule, unlock push) | |
| `shared/src/protocol.ts`, `shared/src/config.ts` | | A | | | A | |
| test files | new: `meadow.test.ts` | new: `helpers.test.ts` (shared, server) | new: `roomDrag.test.ts` | new: `roofOutline.test.ts` | new: `glaze.test.ts` (shared, server) | new: `overlayMarks.test.ts`, `foundationLook.test.ts` |
| browser suites | new `e2e-meadow.mjs` | new `e2e-helpers.mjs` | A: `e2e-drag.mjs` (3 checks) | A: `e2e-roofs.mjs` (1 check) | A: `e2e-activities.mjs` (2 checks) | — |

**Parallel:**
- **#1, #3 and #6 share no function with anyone** and can be built at the same time. #1 and #6 both
  touch `Terrain.tsx`, but different functions.
- **#4 can run with them.** It shares `building.ts` and `actions.ts` only at function level (roof
  functions and roof aim).
- **#2 and #5 both touch `building.ts`, `server/src/building/index.ts` and `BuildUi.tsx` at named
  functions.** They can be built in parallel worktrees, but **#5 merges after #2**, as the vetter
  ruled.
- **Merge order:** 6 → 3 → 1 → 4 → 2 → 5. Polish and client-only items go first; then the new land,
  so every later regression run covers it; helpers before glaze.

**Common rules:**
- Real multiplayer only; server-authoritative.
- Player text: sanitize + filter + caps; refused while chat-muted; rate-limited; reportable.
- Procedural assets; desktop and phone.
- Zero console errors.
- "Twice in a row" means two consecutive green runs of the named suite.
- New suites go in `e2e-all.mjs` with their own default port.
- No AI or model names.

---

### 1. Cove Meadow: new land to build on (stage 1)

**Type:** new feature · **Size:** M

**Player-visible result.** South-west of the Residential District, the shallow sea between the
gardens and the Waterfront has become land:
- **The meadow:** **Cove Meadow**, a broad, gently rolling headland of open grass. A short gravel
  trail leads into it from the Residential lane, with a little signpost: "Cove Meadow — open land".
- **The seam:** where the old shore was, a soft grassy hollow keeps the memory of the beach.
- **Building:** you can build there like anywhere else. The overlay shows it green, slopes get
  foundations, and the map shows the new coastline and the "Cove Meadow" label.
- **Nature:** none yet (no trees or rocks to clear in stage 1). It is empty land to grow into.

**Why now.** It is the owner's standing pain: "limited space is making it hard to grow". Cycle 04
measured that margins only add 2.8%. The island's buildable share is about two thirds of its land,
and the rest is paths, the square, protected places and steep or wooded ground the owner wants
kept. New land is the only real lever.

**Where, and how much (estimates, to be measured).**
- **Where:** the patch sits over the sea at bearing about 125°-140° from the origin (`atan2(z, x)`),
  between the Residential District (centre (-34, 16), radius 16) and the Waterfront (centre (12, 43),
  radius 12). That is roughly centred near (-38, 50). It is a rounded ellipse about 50 m along the
  coast × 26 m deep, attached to today's shore and reaching at most about 18 m past it. It stays
  inside `WORLD_BOUNDS` (z ≤ 75) and away from the dock, the creek mouth (north-west) and The
  Unknown (north).
- **Area:**
  - new land: an ellipse of π·25·13 ≈ 1,020 m², of which an estimated **700-850 m²** lies over
    today's sea;
  - island land: about π·57² ≈ 10,200 m² today, so the gain is **+7-8% land**;
  - buildable: with about 75% of the new land buildable (a shore band and the trail margin
    excepted), an estimated **+500-650 m²**, about **+8-10% buildable land**.
- **All figures are estimates.** Criterion 3 measures them with G's 0.5 m buildable sampler, and the
  measured numbers replace these in README.

**How (the important constraint: nothing existing moves).**
- New pure `shared/src/world/meadow.ts`: the ellipse, `meadowDistance(x, z)` (inward distance from
  its edge), and a gentle height profile. The meadow rises from 0.25 m at its edge and at the old
  shoreline seam to a plateau of about 1.0-1.4 m, with a low sine roll.
- `shared/src/world/terrain.ts`:
  - `terrainHeight` keeps **exactly** today's value wherever `inlandDistance ≥ 0` (old land, bit for
    bit);
  - over old sea it returns the meadow height where `meadowDistance > 0`, else the old seabed;
  - a new `landDistance = max(inlandDistance, meadowDistance)` drives `isOnIsland`, and
    `islandOutline` (map, coastline) traces the union;
  - **`inlandDistance` itself is unchanged**, because `shared/src/world/nature.ts` seeds trees,
    bushes and rocks from it, and changing it would reshuffle nature ids and break every cleared
    record.
- Walkability, collision (`isGroundWalkable` reads `terrainHeight`), building (`buildableAt` →
  `isOnIsland`) and the server follow automatically, because they share these functions.
- Client consumers switched from `inlandDistance` to `landDistance` where they mean "is this land":
  - `Terrain.tsx` (ground colour and sand band);
  - `Nature.tsx` (grass tufts only; the seeded nature list stays as is);
  - `audio/surface.ts` (sand vs grass footsteps);
  - `ambienceMix.ts` (sea sound distance).
- World data (append): a `cove_meadow` location (`flatten: false`, so no pad changes old terrain),
  a short path stub from the nearest Residential path, and one signpost interactable at the trail
  head.

**Costs and risks.**
- **World data hash changes.** `server-integration` computes its fingerprint from shared data and
  needs no edit, but a run against an old server refuses, as designed.
- **Nav:** the client NavGrid covers `WORLD_BOUNDS` already, so no bounds change. Its walkable cells
  simply grow.
- **Perf:** the terrain mesh already spans `WORLD_BOUNDS`, so there are no new terrain triangles.
  Grass tufts add instances inside the existing instanced mesh. The cap is ≤ +3% whole-frame
  triangles at a view over the meadow (`perf:baseline` plus one new view).
- **Protected zones:** the new path's margin, the signpost's margin and the shore band. No
  interactable or discovery may lie in or within 3 m of the patch; this is tested. No secret is
  affected, and the hidden discoveries' positions are unchanged.
- **Existing pieces:** none can be affected, because old-land heights are bit-identical (criterion 1)
  and pieces were never allowed on water.
- **Look:** the seam must read as a natural hollow, not a ditch. Review by screenshots; the hollow
  depth is a tunable.

**Acceptance criteria.**
1. `shared/test/meadow.test.ts`:
   - on a 0.25 m grid over `WORLD_BOUNDS`, `terrainHeight` is **bit-identical** to a frozen copy of
     today's function wherever today's `inlandDistance ≥ 0`;
   - `TREES`, `BUSHES` and `ROCKS` (ids and positions) are identical to the frozen list;
   - no `INTERACTABLES` entry, `DISCOVERIES` position, spawn point, deck or creek point lies within
     3 m of the patch (the new signpost excepted);
   - `islandOutline` is a simple polygon containing the meadow;
   - every point of the meadow is reachable on foot from the Town Square spawn (flood fill with
     the shared collision).
2. `shared/test/meadow.test.ts` (seam): along the old shoreline inside the patch, ground height is
   always ≥ `WALKABLE_MIN_HEIGHT` + 0.1, and the steepest slope on the seam is ≤ the slope limit
   for ground furniture (0.5 m over a piece).
3. Measurement in the same file (logged, and asserted with a floor): new land area, new buildable
   area, and buildable share before and after, using G's 0.5 m sampler. It asserts new buildable
   area ≥ 400 m² (a floor below the estimate). The measured numbers go into README in place of the
   estimates above.
4. `npm test` and typecheck are green. `npm run perf:baseline` passes with one added meadow view, and
   its whole-frame triangles stay within +3% at the existing views.
5. `npm run e2e:meadow` (new, `MEADOW_PORT` 2701, desktop A + Pixel 7 touch B), twice in a row,
   **four checks**:
   1. A walks by click-to-move from the Residential lane onto the meadow; the server position is
      inside the patch.
   2. B, on the meadow, sees green overlay cells there and builds a 2x2 hut with a roof by touch;
      A sees it.
   3. Restart: the hut is still there and a late joiner sees it. The map panel shows the new
      coastline and the "Cove Meadow" label.
   4. Zero console errors.
6. Screenshots (`docs/screenshots/meadow/`): the meadow by day and night, the seam close up, and
   the map on desktop and phone. Review bar: it looks like it was always part of the island.

---

### 2. Help build my home, stage 1 (helpers)

**Type:** new feature · **Size:** M · **Migration:** #7

**Player-visible result.**
- **Inviting:** in the Home panel, **Invite a helper** lists players near you in your room
  instance. They get "Ivy invited you to help build Fern Cottage" with Accept / Decline.
- **What a helper can do:**
  - put furniture inside your home (on an unpropped house);
  - hang pictures and shelves on your walls;
  - put lamps on your tables;
  - build upper-storey walls and floors on your walls.
- **What a helper can't do (stage 1):** roofs, and ground pieces on a house that stands on a stone
  foundation. Both are refused with a clear reason.
- **Who removes what:** selecting a helper's piece shows "added by Wren". You can remove anything a
  helper placed for you, always, even after you stop calling it home or uninvite them. Removing one
  of your walls takes the helper pieces resting on it, and the helper gets a notice. Helpers can
  always remove their own pieces.
- **Limits:** up to 4 helpers; blocking either way ends it.

**Why now.** It is cycle 05 item #1 by the vetter's ruling, built on a quiet `building.ts`. It
answers "hard to grow" with friends, and it is the regular's ask since cycle 01.

**Files / areas.**
- **Migration #7:**
  - `home_helpers (world_id, owner_profile_id, helper_profile_id, invited_at, accepted_at NULL,
    PRIMARY KEY (world_id, owner_profile_id, helper_profile_id))`;
  - `ALTER TABLE build_pieces ADD COLUMN host_profile_id TEXT NULL`. This is the home owner a helper
    piece was placed for, set at placement and never changed; the host may remove it forever.
- **New `shared/src/helpers.ts`** (pure): `helperMayPlace(kind, supports, rel, houseIsPropped)` and
  `mayRemove(remover, piece)` (owner of the piece, or its host).
- **`shared/src/building.ts`**, at the named functions:
  - **Support rule:** a piece rests on its own builder's pieces, or, for an accepted helper inside
    the owner-only home room + 1 m, on the **owner's** pieces. The owner never rests on helper
    pieces, and helpers never rest on other helpers' pieces.
  - **Cascade:** any owner removing their own piece cascades every dependent of another owner,
    **independent of home or relation status**. Under the support rule only helper pieces can be
    such dependents.
  - **Stage 1 cuts:** no helper `house_roof` or legacy roofs (roof support and the homes room both
    read the owner's roof); no helper level-0 pieces on a house whose walls have a stone foundation
    (`foundationBase` is per owner).
  - Helper pieces count against the helper's own cap (already true: `PieceIndex.perOwner`).
- **`server/src/building/index.ts`**: place/remove/cascade checks with the relation and
  `host_profile_id`; the host's removal refusal is lifted.
- **New `server/src/homes/helpers.ts`**:
  - invite / accept / decline / uninvite;
  - 24 h invite expiry;
  - cap of 4;
  - a block either way uninvites;
  - invites only to players in the same room instance within chat proximity, by server positions;
  - protocol and config appends.
- **Client:**
  - `HomeHelpers.tsx` (the Home panel section and the invite toast);
  - `BuildUi.tsx` selection card ("added by Wren", owner Remove);
  - `actions.ts` remove flow for pieces you host.

**Risks.**
- **The support rules every placement uses.** Answered by:
  - every existing building, roof, slope and drag test unchanged and green;
  - the property test in both directions;
  - no behaviour change without a relation (a recorded fixture of 2,000 placements validates
    identically before and after).
- **Unwanted additions by a helper.** The host can always remove them and can uninvite.

**Acceptance criteria.**
1. `shared/test/helpers.test.ts`:
   - a helper's upper wall on the owner's wall inside the home → ok, and 2 m outside → refused;
   - a non-helper → refused;
   - the owner placing on a helper piece → refused;
   - a helper on another helper's piece → refused;
   - a helper roof → refused with its reason;
   - a helper level-0 piece in a propped house → refused with its reason;
   - the owner removes a supporting wall → helper dependents cascade, also **after** the home is
     cleared and after uninvite;
   - the host removes a helper piece after the helper left → ok;
   - a helper removing an owner piece → refused;
   - a property test of 500 random sequences: afterwards every player can remove every piece they
     own, top-down, and every host every piece they host.
2. The fixture of 2,000 placements validates identically with no relations. All existing
   `shared/test/building*.test.ts`, `roofs.test.ts`, terrain/slope and drag tests are green and
   unchanged.
3. `server/test/helpers.test.ts`:
   - invite (same instance and proximity only) / accept / decline / expire;
   - cap 4;
   - a block uninvites;
   - forged placement as a non-helper → refused;
   - `host_profile_id` stored and surviving restart;
   - migration #7 applies on a fresh DB and on one at #6, and the migration-list assertions pass.
4. `npm run e2e:helpers` (new, `HELPERS_PORT` 2702, desktop A owner + Pixel 7 touch B), twice in a
   row, **five checks**:
   1. A invites B from the Home panel; B accepts by touch.
   2. B places a chair inside and a picture on A's wall; A sees both, with "added by B".
   3. B's attempt at a roof on A's house is refused with the reason shown.
   4. A stops calling it home, then removes the wall holding B's picture: both go on both clients,
      and B gets the notice.
   5. Restart: the relation and the chair persist, A removes the chair; zero console errors.

---

### 3. Room drag and "Floor this room"

**Type:** update · **Size:** S-M · **Client only**

**Player-visible result.**
- **Room mode:** a third drag mode next to Line and Area. Drag a rectangle with a wall kind and the
  ghost becomes a whole room: walls round the outline, **one doorway** on the side nearest you
  (Rotate moves it to the next side), and, if the ground is sloped, floor tiles inside at the house
  level. A 4x4 room is **one drag** (8 walls + 4 floors = 12 pieces, within the 16 cap). A 6x4 room
  without floors is 10 walls.
- **Floor this room:** walk into a house you built that has no floor (for example, a propped house
  standing on bare slope), and the build status strip offers **Floor this room**. One tap plans the
  floor tiles for the room and places them through the same queue.

**Why now.** Cycle 04's drag left a 4x4 room at about 5 drags, and the backlog row "floorless propped
house walks on bare slope" is still open. This makes building a house feel easy, the owner's second
pain, without touching the engine. The "implied floor" is delivered by placing real floor pieces:
nothing invisible changes how players walk, and `walkSurfaceAt` stays as it is for the stairs engine
in cycle 06.

**Files / areas.**
- `client/src/build/dragPlan.ts` (W):
  - new `planRoom(start, end, wallKind, doorSide, floorKind?)`, which reuses `planRun` for each side
    (corners shared once) and `planRect` for floors;
  - floors are added only when any wall would be propped, or when the player turns floors on
    (a checkbox in Room mode);
  - capped at 16, so a room that would exceed the cap shows "Too big for one drag — 5 x 4 at most
    with floors" and places nothing.
- New `floorThisRoom(index, me, p)`:
  - it uses `enclosureAt` filtered to **your own** pieces (the homes rule);
  - it plans floor tiles at the house level over the room rect, minus tiles already there;
  - it is offered only when the room has fewer floors than its area needs.
- `dragQueue.ts` / `dragGhosts.ts`: unchanged APIs, reused.
- `BuildUi.tsx`: the Room mode button (in the mode toggle) and the status-strip action.
- `actions.ts`: drag/queue entry points only.

**Risks.**
- **Order matters on a slope** (the vetter's cycle 04 finding): `foundationBase` reads already-placed
  pieces. The queue therefore sends walls first and floors last, re-validating each at send time.
- **The doorway side on touch** (no hover). Rotate cycles it, and the ghost shows the door.
- **The 16 cap** makes rooms larger than about 5x4 a two-drag job. That is stated in the refusal.

**Acceptance criteria.**
1. `client/test/roomDrag.test.ts`:
   - `planRoom` 4x4 gives 8 walls (corners not duplicated) + 1 doorway replacing one wall on the
     chosen side, plus 4 floors only when propped;
   - Rotate moves the doorway to each side in turn;
   - an oversized room is refused with the text and an empty plan;
   - on a 0.6 m slope all pieces get one level;
   - every request equals what the single ghost would send.
2. `client/test/roomDrag.test.ts` (floor this room):
   - a propped 4x4 with no floors plans 4 tiles;
   - one with 2 tiles plans the missing 2;
   - a room partly made of another owner's walls is not offered (the owner-only rule);
   - a full floor is not offered.
3. `npm test` and typecheck are green. `e2e:drag` (existing checks), `e2e:terrain` and `e2e:build2`
   pass once on the final tree.
4. **Three checks added to `e2e:drag`** (twice in a row):
   1. A, on flat ground, drags one room (Room mode); the server holds 7 walls + 1 doorway, and B
      sees them.
   2. B (touch), on a slope, drags a room; all pieces are on one level and the floors are placed.
      A walks in up the steps and stands on the boards (server y).
   3. A walks into an older floorless propped hut and taps **Floor this room**; the floors appear
      on both clients and A stands on the boards.

---

### 4. Joined L roofs

**Type:** update · **Size:** M

**Player-visible result.** Point the roof tool at an L-shaped house built from your walls and the
ghost becomes **one roof**: two ridges meeting, a proper valley folding in at the inside corner,
eaves running continuously round it, and the same tile courses. Today it is two roofs crossing
(`docs/screenshots/build/house-L-*`). Any other shape (T, U, irregular) still gets today's rectangle
roofs, with a short hint: "One roof covers rectangles and L shapes".

**Why now.** It is on the cycle 05 list by ruling. It pairs with room drag (two drags now make an L
house), and the roof is the silhouette of every house, which matters for a finished look.

**Files / areas.**
- `shared/src/building.ts` roof functions only:
  - `RoofParams` gains an optional `outline` (6 corners, L only, 0.5 m grid, compact string; old
    params unchanged and still valid);
  - `parseRoofParams` and its caps;
  - `detectRoofOutline` next to `detectRoofSpan`;
  - `roofEdgesSupported` per outline edge;
  - `roofRise` for the larger wing.
- `client/src/build/meshes2.ts`: an L roof generator. Two gable (or hip) wings meet with a valley
  pair; tile courses are clipped to each facet; caps run along the ridge and valleys. Built in
  `meshes2.ts` like the hip work, with the town kit untouched.
- `client/src/build/actions.ts` roof-aim functions: detect the L first, else fall back to the
  rectangle.
- No migration: params are stored as a string already.
- The homes room (`houseFor`) already accepts an L with two roofs. Test that it accepts one L roof
  too.

**Risks.**
- **Geometry edge cases:** narrow wings (2 m) and wings of unequal width. Answered by restricting to
  wings ≥ 2 m, equal pitch, and a ridge height set by the wider wing.
- **Triangles:** ≤ the sum of two separate roofs.
- **The cutaway clip and picking** use each piece's bounds. Test that cut heights still work on the
  L.

**Acceptance criteria.**
1. `shared/test/roofOutline.test.ts`:
   - L outlines in all four orientations and both chiralities are detected;
   - a T or U → not an L (rectangle fallback);
   - support per edge (≥ half walled on ≥ 5 of 6 edges, porch allowed);
   - params round-trip and fuzzed parse refuses malformed input;
   - old rectangle params validate unchanged;
   - `houseFor` accepts one L roof.
2. `client/test/roofOutline.test.ts`:
   - the L roof's facets meet within 1 mm (valleys and ridges);
   - the eave line equals the rectangle roofs' eave line;
   - corner heights match `roofRise`;
   - triangles ≤ two separate roofs of the same wings.
3. Screenshots of the L house before and after (four rotations, day and night), and the built-interior
   cutaway inside an L house.
4. `npm test` and typecheck are green. **One check added to `e2e:roofs`**: A builds an L (two drags
   if #3 merged, else walls staged through the server) and roofs it in one click; B sees one roof
   piece. Twice in a row with the existing checks unchanged.

---

### 5. Workshop finale: glaze colours

**Type:** new feature · **Size:** M · **No migration**

**Player-visible result.** After the six outdoor projects, Bram has one last one: **"Glazes for the
kiln"**. When the town finishes it, every builder's palette gains **two glazed roof colours**
(sea-green and honey) and **two painted wall colours** (sage and oxblood) for existing pieces. Until
then those swatches show softly greyed: "Made at the Workshop — stage 1 of 3". The Gazette names
who did the work. After that the Workshop says, truthfully, that every project on the list is done,
and the town has something to show for it.

**Why now.** It is on the cycle 05 list by ruling, after helpers. It closes the Workshop's arc for
the final cycle: progression without currency (D4), shared by the town, and visible on every house.

**Files / areas.**
- `shared/src/activities.ts` (append): project 7 with `unlocks: { variants: [{kind, variant}] }`.
- `shared/src/building.ts`:
  - the four new variants flagged `unlockedBy: 'glazes'` in the catalog;
  - **one early-return check at the top of `validatePlacement`** (reason `locked`, with a visible
    text);
  - existing variants are never gated.
- `server/src/activities/index.ts`:
  - project completion calls the building service's new `setUnlocked()`;
  - anti-farming: only profiles at least `WORKSHOP_MIN_PROFILE_AGE_MINUTES` old (default 30,
    `server/src/env.ts`; set to 0 in the existing activity suites' env so they are unchanged) count
    towards a stage's distinct-player threshold.
- `server/src/building/index.ts`: the new `setUnlocked()`, and the unlocked set in the first
  snapshot chunk plus `S2C.buildUnlocked`.
- Client: the `BuildUi.tsx` style swatch shows the locked state; the variant colours go in the
  materials table.
- Thumbnails come from the real templates automatically.

**Risks.**
- **Changing how contributions count** (the profile age rule). Answered by the env override, its
  default listed in README, and the existing suites set to 0.
- **The new colours must sit in the warm muted palette.** Review by screenshots next to the existing
  swatches.

**Acceptance criteria.**
1. `shared/test/glaze.test.ts`:
   - project 7 is last and carries the unlocks;
   - a locked variant is refused (`locked`, with text) and accepted after unlock;
   - every pre-existing variant is never gated (all kinds × variants).
2. `server/test/glaze.test.ts`:
   - completion unlocks across room instances and survives restart;
   - a forged placement of a locked variant is refused;
   - profiles younger than the threshold don't count as distinct, and do with the env at 0;
   - a late joiner receives the unlocked set.
3. `npm test` and typecheck are green. Existing `e2e:activities` checks pass unchanged.
4. **Two checks added to `e2e:activities`** (lowered `WORKSHOP_STAGE_*`,
   `WORKSHOP_MIN_PROFILE_AGE_MINUTES=0`, completed projects 1-6 seeded through the server):
   1. A and B finish project 7; both palettes show the new swatches unlocked.
   2. B places a sea-green roof and A sees it in that colour; restart, and it is still unlocked.
5. Swatch and house screenshots in each new colour, by day and night.

---

### 6. Finishing pass: calmer overlay, kinder plinths, the fire ring, cleared trees on the map

**Type:** update · **Size:** S-M · **Client only**

**Player-visible result.**
- **Overlay:** the buildable overlay is quieter. Buildable land is a faint warm tint without a
  visible grid; "clear first" is a soft hatch; protected land is a few muted dots at the edges of
  the protected area rather than everywhere; too-steep ground is one amber outline instead of
  stacked contours.
- **Foundations:** they look like the town's stonework: coursed fieldstone with a lighter capstone,
  and door steps broken into landings when they would be long, rather than a flat grey plinth.
- **The fire ring** at the waterfront bench circle is moved to a spot you can see from the default
  camera.
- **Cleared trees** no longer leave a dark baked shadow on the ground or a tree mark on the map.

**Why now.** The backlog has four open polish rows (overlay dots and contours busy; long door stairs
and flat grey plinth look; fire ring hidden behind the Boathouse; cleared trees still on the map and
in the baked shade). As the last cycle, the world should look finished where players look most:
while building, and at the waterfront.

**Files / areas.**
- `client/src/build/BuildableOverlay.tsx` (W): marker styles and density only. Classes and rules are
  unchanged.
- `client/src/build/Foundations.tsx` (W): plinth geometry with stone courses and a capstone, and door
  steps with a landing every 4 steps. Triangle budget ≤ today's × 1.5 per foundation (measured).
- `client/src/activities/Outdoor.tsx`: `PROJECT_SITES.fireRing` only. The new site must stay inside
  already protected ground and clear the walk lines (the same test the cycle 03 builder used, plus
  a camera-visibility check at the default rotation). If no spot passes, give it a small solid
  collider via the outcome's footprint instead, and say so.
- `client/src/world/Terrain.tsx`: the baked shade sampler skips cleared tree ids (reads the cleared
  set from `client/src/build/sync.ts` read-only), and re-bakes the affected terrain chunk when the
  set changes.
- `client/src/ui/panels/MapPanel.tsx`: tree marks are filtered by the cleared set.

**Risks.**
- **Re-baking shade** on a tree clear could hitch. Limit it to the affected chunk, and debounce.
- **The fire ring constraints** were hard last time. The collider fallback is spelled out.

**Acceptance criteria.**
1. `client/test/overlayMarks.test.ts`: the classes per cell are identical to before (the same sample
   points as cycle 04's test), and fewer marker instances are drawn for the same scene (asserted
   ≤ 40% of before).
2. `client/test/foundationLook.test.ts`:
   - plinth height and footprint are unchanged (the foundation still meets the ground at the lowest
     point and the piece's base);
   - the step count is the same as before;
   - a landing every 4 steps;
   - triangles ≤ 1.5× today's.
3. Fire ring: a unit test that the new site is inside protected ground, clears every path and walk
   line by the same margin as the cycle 03 test, and projects on screen at the default camera from
   the waterfront spawn (or the collider fallback test, if used).
4. Cleared trees: a unit test that the baked shade at a cleared tree's spot equals the shade with no
   tree, and the map's tree list excludes cleared ids.
5. Screenshots before and after (`docs/screenshots/finish/`): the overlay on a slope and near a path
   (desktop and phone), a propped house's foundation and door steps by day and night, the fire ring
   from the default camera, and a cleared tree's spot and the map. Review bar: quieter, warmer,
   nothing reads as a debug layer.
6. `npm test` and typecheck are green. `e2e:terrain` and `e2e:phone` pass once on the final tree.

---

## After cycle 05 (for the backlog)

| Item | Type | Note |
|---|---|---|
| Stairs engine (stage 1), then walking upstairs (stage 2) | update | Cycle 06 by ruling: `BUILD_UPSTAIRS` flag, level-0 equivalence test, Unstuck. |
| Doors that close, stage 1 (no latch) | update | After the stairs engine; binding D6 no-trap constraints. |
| Helpers stage 2: helper roofs and helper ground pieces on propped houses | new feature | Needs a shared-roof / shared-foundation rule that keeps "nobody griefed out of their own pieces". |
| Cove Meadow stage 2: meadow nature (wildflowers, a few clearable bushes with a new id prefix), lamps along the trail | update | Stage 1 is bare land by design. Nature must use its own seeded list so old ids never shift. |
| A second new-land patch (e.g. the eastern headland past the Workshop) | new feature | Only if the meadow fills. The same bit-identical terrain method. |
| House 4: the Seed House with garden plots | new feature | Confirmed for later; same footprint, terrain-pad and door checks as the Post House. |
| Finer build culling (per-instance or smaller cells for large groups) | performance | Measure with the meadow, overlay and drag ghosts in the scene. |
| Rain, stage 1 | update | The same weather in every instance; perf baseline before and after. |
| Pickups and hidden discoveries can be walled off at today's margin | update | Measure, then a ring rule or larger margins for those two kinds (from Brief G). |
| T/U roofs; legacy roof tile migration | update / maintenance | After L roofs have been in use. |
| World-wide online count across instances | update | A standing chore. |
| Adaptive quality step-down | performance | Needs real-device frame readings (owner). |
| Real Postgres / Supabase verification | maintenance | Needs the owner (hosted infrastructure). |
