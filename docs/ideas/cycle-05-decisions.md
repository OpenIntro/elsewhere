# Cycle 05 — Vetting decisions (last requested cycle)

Date: 2026-11-29. Input: `cycle-05-proposals.md` (6 proposals + an "after cycle 05" list).
Read-only pass on the working tree: cycle 03 is verified at `74585bc`, and cycle 04's five briefs are
being merged on top. No builds, tests, servers, browsers or git commands were run.

Briefs are written for parallel, isolated worktrees branched from the **verified cycle 04 commit**:
- every brief is S or M;
- a file has one owner, except the function-level splits declared below;
- each brief has at most one small browser suite (≤ 5 checks), on ports 2691-2695;
- builders run only typecheck, unit tests and their own suite;
- one combined QA run uses the "Regressions QA must watch" table.

## Verdicts

| # | Proposal | Type | Size | Verdict |
|---|---|---|---|---|
| 1 | Cove Meadow: new land to build on (stage 1) | new feature | M | **approved with changes** → Brief MD |
| 2 | Help build my home, stage 1 (helpers) | new feature | M | **approved with changes** → Brief HP (migration #7) |
| 3 | Room drag and "Floor this room" | update | S-M | **approved with changes** → Brief RD |
| 4 | Joined L roofs | update | M | **approved with changes** → Brief LR |
| 5 | Workshop finale: glaze colours | new feature | M | **deferred** (top of the after-cycle-05 list) |
| 6 | Finishing pass | update | S-M (now S) | **approved with changes** → Brief FP: overlay and plinth look, fire ring; the cleared-trees part is dropped (done by cycle 03 QA) |

Five approved: two new features, three updates. One migration (#7).

**Why glaze waits:**
- It would be a third editor of `validatePlacement`, `server/src/building/index.ts` and
  `BuildUi.tsx`, on top of helpers and L roofs.
- It changes how Workshop contributions count (the profile-age rule) in the very last cycle,
  with no follow-up cycle to catch fallout.
- The Workshop already ends truthfully after project 6 ("Every project on the list is done").

So it is the first item after cycle 05, not a loose end.

## Evidence and reasoning per proposal

### 1. Cove Meadow — approved with changes (Brief MD)

Checked:
- `shared/src/world/terrain.ts`: `shoreRadius`, `inlandDistance`, `isOnIsland`, `islandOutline`,
  `rawHeight` (sea `max(-6, 0.25 + d·0.5)`, land from 0.25 at the coast), the pads (`d > 0` only),
  `heightAt`.
- `shared/src/world/ground.ts` (`isGroundWalkable` = height > 0.12, so it follows `terrainHeight`).
- `shared/src/world/nature.ts` l.52-150.
- `shared/src/building.ts` `buildableAtWith` l.802-803.
- `server/src/http/api.ts` `worldDataHash` (interactable anchors + collider count).
- Clients of the coastline: `client/src/world/Terrain.tsx` l.181, `Nature.tsx` l.335,
  `world/arch/dressing.ts` l.33, `audio/surface.ts` l.77, `audio/ambienceMix.ts` l.93,
  `ui/panels/MapPanel.tsx` l.125.
- `client/src/world/Water.tsx` (depth and foam baked from `terrainHeight`, so it follows
  automatically); `Life.tsx` (buoys and boat at the dock, x 6-25).
- The pinned hashes in `shared/test/margins.test.ts` l.338-346 (175 trees, clearable ids, tree
  answers).

**Three defects the committee missed. Each would change existing world data, and each is fixed in
the brief.**
1. **Nature ids would shift.** `nature.ts` places trees, rocks and bushes sequentially (`bush_${n}`)
   and rejects candidates near **every** `INTERACTABLES` entry (r 2.4) and **every** `PATHS`
   polyline (`clearOf`, `staticObstacles`). Adding the trail-head signpost and the path stub on old
   land changes which candidates pass, which renumbers every later id and breaks cleared records.
   Fix: new world entries carry `natureNeutral: true` and nature generation skips them. The test
   freezes ids and positions of all `TREES`, `ROCKS` and `BUSHES`.
2. **What can be cleared would change.** Changing `isOnIsland` to the union, as proposed, makes
   beach rocks and reeds 0.3-0.5 m inside the old coast (now inside the seam) clearable. Clearable
   nature is computed through `buildableAtWith(…, NATURE_MARGINS)`, which starts with
   `isOnIsland(p, 0.5)`. Fix: `isOnIsland` / `inlandDistance` / `islandOutline` keep their old
   meaning. New `landDistance` / `isOnLand` / `landOutline` describe the union. `buildableAtWith`
   uses `isOnLand` for build margins and keeps `isOnIsland` for `NATURE_MARGINS`. The existing
   pinned hashes must stay unchanged.
3. **A tree near the new trail would become "kept".** A new path or sign near an old-land tree makes
   `treeKeptFor` answer "by the path" or "by the sign" (it reads `buildableAt` and `INTERACTABLES`),
   which changes the pinned tree answers. Fix: route the stub and place the sign so that the pinned
   tree-answer hash is unchanged. If no route allows that, the nature-margins zone builder also
   skips `natureNeutral` entries.

What is right in the proposal:
- old-land `terrainHeight` stays bit-identical;
- the terrain mesh spans `WORLD_BOUNDS` already, so there are no new terrain triangles;
- the NavGrid covers `WORLD_BOUNDS`;
- walkability, collision and the shore follow from `terrainHeight`, so the server slides players
  along the new coast exactly as along the old one;
- water foam is baked from the terrain.

**Server:**
- No code change. `isGroundWalkable`, `resolveMovement` and `buildableAt` follow the shared
  functions; `WORLD_BOUNDS` and the build range are unchanged.
- `worldDataHash` changes (the new signpost), as designed: `server-integration` against an old
  server refuses.

**A saved world from before loads unchanged:**
- every piece is on old land, whose heights are bit-identical;
- nature ids are frozen, so every `nature_cleared` row still names the same plant;
- saved player positions are on old land;
- the homes, letters and helpers tables are untouched.

The brief's criterion 1 proves this.

### 2. Help build my home, stage 1 — approved with changes (Brief HP)

Checked:
- `shared/src/building.ts`: the support owner checks in `validatePlacement` (mount, surface,
  upper-storey walls and slabs, roofs), the removal texts, `foundationBase` filtered by owner,
  `PieceIndex.perOwner`.
- `client/src/build/BuildUi.tsx`: `SelectionCard`, where `mine = p.ownerId === me` decides Remove
  vs Report; the card already says "Built by <name>".
- `server/src/homes/`, `server/src/persistence/migrations.ts`.

The proposal applies the cycle 04 binding rules correctly: host column, cascade independent of
home status, owner never on helper pieces, no helper on helper, no helper roofs, no helper ground
pieces on propped houses. Remaining findings:
- **Owner roofing a helper-built storey.** The owner's roof would rest on helper walls, which the
  rule forbids. That is correct (no griefing), but the refusal needs its own text: "Some of these
  walls were added by a helper — remove them or let them stay unroofed". It is tested.
- **The card already shows the builder.** "added by" is a text change, and the owner's Remove on
  hosted pieces is the only logic change in `SelectionCard`.
- **Hosts are needed on the client.** Clients need `hostId` for the card. It goes on the wire as
  an optional field appended to `PieceWire` (protocol append) and is parsed in
  `client/src/build/sync.ts`.
- **Neither direction is griefed:**
  - the owner can always remove their own pieces (cascading helper dependents) and every piece they
    host;
  - a helper's pieces can carry only that helper's own pieces, so the helper can always remove them
    top-down;
  - nobody else can rest on either.

### 3. Room drag and "Floor this room" — approved with changes (Brief RD)

Checked: `client/src/build/dragPlan.ts` / `dragQueue.ts` / `dragGhosts.ts` and `aimRequest` (cycle 04
D), `shared/src/homes.ts` (owner-only `houseFor` index), `foundationBase`.

- Every piece stays an ordinary `C2S.build` sent through the cycle 04 queue: same bucket, caps,
  bans, block rule and refusal policy, with no batch message.
- Walls go first and floors last, each re-validated at send.
- **Changed:** adding three checks would take `e2e:drag` from 5 to 8 checks. RD gets its own small
  suite instead, and `e2e:drag` stays unchanged.
- "Floor this room" uses the **owner-only** room, so you can never be offered someone else's room.

### 4. Joined L roofs — approved with changes (Brief LR)

Checked:
- `shared/src/building.ts`: `RoofParams` l.432, `parseRoofParams` l.458, `footprintOf` l.510,
  `roofEdgesSupported` l.1121, `findRoofSpan` l.1837.
- `shared/src/buildEnclosure.ts` (`isCover`, and covers collected by `footprintOf` rectangles,
  l.63-158).
- `client/src/build/meshes2.ts`.

**Missed:** every consumer treats a roof's footprint as **one rectangle**. For an L that is the
bounding box, which includes the empty inner corner. Then:
- the built-interior cutaway opens for a player standing outdoors in the notch;
- the homes room (`houseFor` via `enclosureAt`) is the bounding box, whose outline does not run
  along the L's walls, so a doorway in the notch may not count;
- clashes treat the notch as roofed.

Fix: a roof with an outline exposes `footprintPartsOf(p)` (two rectangles). `enclosureAt` covers,
the homes room and the roof clash rule use the parts. Fade, picking and the cut clip may keep the
bounding box; that is documented and screenshot-checked.

### 5. Workshop finale: glaze colours — deferred

Sound design, wrong cycle (see "Why glaze waits"). When it returns it must:
- keep the early-return lock check separate from helpers' support checks;
- put `setUnlocked()` in `server/src/building/index.ts` as its own function;
- set `WORKSHOP_MIN_PROFILE_AGE_MINUTES=0` in every existing suite that finishes a project
  (activities, combined).

### 6. Finishing pass — approved with changes (Brief FP)

Checked: `client/src/build/BuildableOverlay.tsx`, `client/src/build/Foundations.tsx` (its header
already describes "a fieldstone plinth … a lighter capstone course", and steps come from shared
`doorStairsOf`), `client/src/activities/Outdoor.tsx` `PROJECT_SITES.fireRing`,
`shared/test/workshopProjects.test.ts` (frozen copy of the sites).

- **Dropped:** cleared trees on the map and the baked shade. Cycle 03 QA has done both.
- **Cut: door-step landings.** Step positions and heights come from shared `doorStairsOf`, which
  also drives where feet stand (`walkSurfaceAt`). Landings would make the rendered steps disagree
  with the walking surface, or would change a shared rule in a client polish item. FP restyles the
  plinth and steps visually only, with the tread tops unchanged.
- **Fire ring:** moving it means updating the frozen copy in `workshopProjects.test.ts`. FP owns
  exactly that entry.
- Size is now S.

## Function-level ownership (the only shared files)

| File | MD | HP | RD | LR | FP |
|---|---|---|---|---|---|
| `shared/src/building.ts` | the island check at the top of `buildableAtWith` (`isOnLand` vs `isOnIsland` by margin set); the nature-margin zone filter for `natureNeutral` only if needed | the ownership/support checks in `validatePlacement` for mounts, surfaces, upper walls and slabs (not the roof branch); `PlacementContext` (append field); removal permission and cascade helpers; their refusal texts | — | `RoofParams`, `parseRoofParams`, `roofParamsString`, `roofRise`, the roof branch of `footprintOf` + new `footprintPartsOf`, `roofEdgesSupported`, `findRoofSpan` / `roofSpanAt` + new `detectRoofOutline`, the roof-only branch of `validatePlacement` (roof support and roof clash) | — |
| `client/src/build/actions.ts` | — | the select/remove flow for pieces you host | drag/queue entry points (room mode, floor this room) | roof-tool aim (`roofAim*`) | — |
| `client/src/build/BuildUi.tsx` | — | `SelectionCard` / `SelectionCardBody` | the drag mode toggle and the status strip | — | — |

Any helper a brief needs in a shared file goes in a **new** function placed at the end of the file.
Nobody reformats or moves code they do not own.

## File ownership (whole files)

| Owner | Files |
|---|---|
| **MD** | `shared/src/world/terrain.ts`, new `shared/src/world/meadow.ts`, `shared/src/world/nature.ts` (the `natureNeutral` skip only), `shared/src/world/locations.ts` / `paths.ts` / `interactables.ts` (append-only entries), `client/src/world/Terrain.tsx`, `client/src/world/Nature.tsx` (grass tufts), `client/src/audio/surface.ts`, `client/src/audio/ambienceMix.ts`, `client/src/ui/panels/MapPanel.tsx` (outline + label), `scripts/perf-baseline.mjs` (one added view), `docs/perf/baseline.json`, new `shared/test/meadow.test.ts`, new `scripts/e2e-meadow.mjs`, `docs/screenshots/meadow/` |
| **HP** | new `shared/src/helpers.ts`, `server/src/building/index.ts`, `server/src/building/repository.ts`, `server/src/persistence/migrations.ts` (#7), `server/src/homes/index.ts` + new `server/src/homes/helpers.ts`, `client/src/build/sync.ts`, new `client/src/ui/panels/HomeHelpers.tsx`, `client/src/ui/panels/SimplePanels.tsx` (`HomePanel` mount), `client/src/ui/panels/PlayerCard.tsx` (invite action, optional), new `shared/test/helpers.test.ts`, new `server/test/helpers.test.ts`, new `scripts/e2e-helpers.mjs` |
| **RD** | `client/src/build/dragPlan.ts`, `dragQueue.ts`, `dragGhosts.ts`, `client/src/build/store.ts`, `client/src/build/build.css`, new `client/test/roomDrag.test.ts`, new `scripts/e2e-roomdrag.mjs` |
| **LR** | `client/src/build/meshes2.ts`, `shared/src/buildEnclosure.ts` (cover collection), `shared/src/homes.ts` (only if `houseFor` needs the parts), `scripts/e2e-roofs.mjs` (one added check), new `shared/test/roofOutline.test.ts`, new `client/test/roofOutline.test.ts`, `docs/screenshots/build/house-L-*` |
| **FP** | `client/src/build/BuildableOverlay.tsx`, `client/src/build/Foundations.tsx`, `client/src/activities/Outdoor.tsx` (`PROJECT_SITES.fireRing` only), `shared/test/workshopProjects.test.ts` (the frozen `fireRing` entry only), new `client/test/overlayMarks.test.ts`, new `client/test/foundationLook.test.ts`, `docs/screenshots/finish/` |

**Shared files:**
- **`shared/src/protocol.ts`, `shared/src/config.ts`:** append-only (HP).
- **`package.json`:** one line each (MD `e2e:meadow`, HP `e2e:helpers`, RD `e2e:roomdrag`).
- **`scripts/e2e-all.mjs`:** one `SUITES` entry each, appended at the end.
- **`scripts/lib/**`:** additive helpers only. New suites launch through `launchBrowser`
  (`scripts/lib/gfx.mjs`).
- **README / ARCHITECTURE:** own paragraphs only.
  - MD: World / "Cove Meadow" and the measured numbers.
  - HP: Homes → helpers, and the Testing row.
  - RD: Controls rows for Room mode and "Floor this room".
  - LR: the house-roof paragraph and the L limitation.
  - FP: Building on slopes look, and the Workshop outcomes line.

**Ports:** MD 2691, HP 2692, RD 2693. LR adds a check to `e2e:roofs` (existing port 2674). FP has
no suite.

**Merge order:** FP → RD → MD → LR → HP. Client-only polish first, then the new land, so every later
regression run includes it. Helpers last: it changes the rulebook.

**Common rules:**
- Real multiplayer only; server-authoritative.
- Player text: sanitize + filter + caps; refused while chat-muted; rate-limited; reportable.
- Procedural assets; desktop and phone; zero console errors.
- "Twice in a row" means two consecutive green runs.
- No AI or model names.

---

### Brief MD — Cove Meadow (new land, stage 1), M

**Goal.** A gently rolling, empty headland south-west of the Residential District, reached by a
short trail. It is buildable like any open land, and nothing that exists today moves.

**Scope in.**
1. **New pure `meadow.ts`:**
   - the patch shape, a rounded ellipse attached to the old shore, about 50 x 26 m, at most about
     18 m past the old coast, inside `WORLD_BOUNDS`;
   - `meadowDistance(x, z)`;
   - a height profile: 0.25 m at the seam and the outer edge, rising to a plateau of 1.0-1.4 m with
     a low roll; the seam hollow depth is a tunable.
2. **`terrain.ts`:**
   - `terrainHeight` is unchanged wherever `inlandDistance ≥ 0`; over old sea it returns the meadow
     height where `meadowDistance > 0`, else the old seabed. It is continuous at both edges.
   - New `landDistance = max(inlandDistance, meadowDistance)`, `isOnLand`, and `landOutline()`
     (union, star-shaped from the origin; sampled like `islandOutline`).
   - `inlandDistance`, `isOnIsland` and `islandOutline` are unchanged in meaning.
3. **`buildableAtWith`:** `isOnLand` for build margins, `isOnIsland` for `NATURE_MARGINS` (one line,
   function-level).
4. **World data (append):**
   - a `cove_meadow` location with `flatten: false`;
   - a path stub from the nearest Residential path;
   - a signpost "Cove Meadow — open land".
   - The stub and the sign carry `natureNeutral: true`, and `nature.ts` skips such entries in
     `staticObstacles` / `clearOf`.
   - Their routing keeps the pinned tree-answer hash unchanged. Otherwise the nature-margin zone
     builder also skips `natureNeutral` (function-level, see the table).
5. **Client consumers switched to `landDistance`** where they mean "is this land": `Terrain.tsx`
   (ground colour, sand band), `Nature.tsx` (grass tufts only), `audio/surface.ts`,
   `audio/ambienceMix.ts`. `MapPanel.tsx` draws `landOutline()` and the "Cove Meadow" label.
   `world/arch/dressing.ts` stays on `inlandDistance`, so decor is unchanged.
6. **No meadow nature** in stage 1.

**Scope out.** Meadow nature, lamps, a second patch, any change to old-land terrain, pads, nature
lists or `WORLD_BOUNDS`.

**Acceptance criteria.**
1. `shared/test/meadow.test.ts`, nothing moves:
   - on a 0.25 m grid over `WORLD_BOUNDS`, `terrainHeight` is bit-identical to a frozen copy of the
     cycle 04 function wherever `inlandDistance ≥ 0`;
   - `TREES`, `ROCKS` and `BUSHES` ids, positions, scales and kinds equal a frozen list taken from
     the cycle 04 commit;
   - the existing pinned hashes in `margins.test.ts` (175 trees, clearable ids, tree answers) pass
     unchanged.
2. Same file, world validity:
   - no `INTERACTABLES` entry (except the new sign), `DISCOVERIES` position, spawn point, deck,
     creek point, `PROJECT_SITES` entry or `Life` water prop (buoys, boat, the dock's moored spots)
     lies within 3 m of the patch;
   - every spawn's flood fill to the Town Square is unchanged.
3. Same file, reachable and safe:
   - every meadow cell with `isGroundWalkable` is reachable on foot from the Town Square spawn
     (flood fill with shared collision);
   - a client `NavGrid` (default options) finds a path from the Residential lane to the meadow's
     centre;
   - along the seam the ground is ≥ `WALKABLE_MIN_HEIGHT` + 0.1, and no 0.5 m step exceeds the
     ground-furniture slope limit;
   - the new coast has the same shape of drop-off as the old one: within 1 m outside `landDistance`
     the ground is not walkable, and `resolveMovement` slides along it (no point where a player
     ends below the water line).
4. Same file, measurement: new land area, new buildable area and buildable share before and after
   (G's 0.5 m sampler, build margins), logged; new buildable area ≥ 400 m². The README estimates are
   replaced by the measured numbers.
5. `npm run perf:baseline` with one added meadow view: whole-frame triangles at the existing views
   are within +3% of the committed baseline, and calls within +2%.
6. `npm test` and typecheck green.
7. `npm run e2e:meadow` (`MEADOW_PORT` 2691, desktop A + Pixel 7 touch B, `launchBrowser`) passes
   twice in a row, **four checks**:
   1. A walks by click-to-move from the Residential lane onto the meadow; the server position is
      inside the patch.
   2. B on the meadow sees green overlay cells and builds a 2x2 hut with a roof by touch; A sees it.
   3. Restart: the hut is there, a late joiner sees it, and the map shows the new coast and the
      label.
   4. Zero console errors.
8. Screenshots in `docs/screenshots/meadow/`: the meadow by day and night, the seam close up, the
   coast with foam, and the map on desktop and phone. Review bar: it looks as if it was always part
   of the island.

---

### Brief HP — Help build my home, stage 1 (migration #7), M

**Goal.** A home owner invites up to 4 helpers. Helpers add furniture, wall mounts, table-tops and
upper storeys on the owner's walls. Nobody can ever be griefed out of their own pieces, in either
direction.

**Scope in.**
1. **Migration #7:**
   - `home_helpers (world_id, owner_profile_id, helper_profile_id, invited_at, accepted_at NULL,
     PRIMARY KEY (world_id, owner_profile_id, helper_profile_id))`;
   - `ALTER TABLE build_pieces ADD COLUMN host_profile_id TEXT NULL` (set at placement for helper
     pieces, never changed).
2. **Pure `shared/src/helpers.ts`:** `helperMayPlace(kind, supports, rel, propped)` and
   `mayRemove(removerId, piece)` (owner or host).
3. **`building.ts`, at the functions in the table:**
   - **Support rule:** a piece rests on its own builder's pieces. For an accepted helper inside the
     owner-only home room + 1 m, it may rest on the **owner's** pieces. The owner never rests on
     helper pieces; helpers never rest on other helpers' pieces.
   - **Cascade:** an owner removing their own piece cascades dependents of other owners, whatever
     the home or relation status. Own dependents still refuse, as today.
   - **Host:** removes any piece it hosts, forever.
   - **Stage 1 cuts:** no helper roofs; no helper level-0 pieces on a house whose walls have a stone
     foundation. Both are refused with their own text.
   - **Owner roofing helper walls:** refused with its own text.
4. **Server:**
   - `server/src/building/index.ts`: place / remove / cascade with the relation and the host; the
     cascade sends a notice to affected helpers.
   - `server/src/homes/helpers.ts`:
     - invite (same room instance, within chat proximity, by server positions);
     - accept / decline / uninvite;
     - 24 h expiry; cap 4; a block either way uninvites;
     - rate limit `homeHelper`.
   - Protocol and config appends. `PieceWire` gains an optional host field, parsed in `sync.ts`.
5. **Client:**
   - `HomeHelpers.tsx`: the Home panel section and the invite toast with Accept / Decline.
   - `SelectionCard`: "Added by <name> for you" on hosted pieces, with Remove for the host.
   - The `actions.ts` select/remove flow for hosted pieces.

**Scope out.** Helper roofs, helper ground pieces on propped houses, helper doors or latches, the
player-card invite route beyond "nearby".

**Acceptance criteria.**
1. `shared/test/helpers.test.ts`, placement:
   - a helper's upper wall on the owner's wall inside the home → ok, and 2 m outside → refused;
   - a non-helper → refused;
   - the owner placing on a helper piece → refused;
   - the owner's roof over a helper-built storey → refused with its own text;
   - a helper on another helper's piece → refused;
   - a helper roof → refused with its reason;
   - a helper level-0 piece in a propped house → refused with its reason.
2. Same file, removal:
   - the owner removing a supporting wall cascades the helper's dependents, also **after** the home
     is cleared and after uninvite;
   - the host removes a helper piece after the helper has left → ok;
   - a helper removing an owner piece → refused.
3. Same file, property test of 500 random place / remove / uninvite / unhome sequences: afterwards
   every player can remove every piece they own top-down, and every host every piece they host.
4. A recorded fixture of 2,000 placements validates identically with no relations. All existing
   `shared/test/building*.test.ts`, `roofs.test.ts`, slope/terrain, homes, margins and drag tests
   are green and unchanged.
5. `server/test/helpers.test.ts`:
   - invite (same instance and proximity only) / accept / decline / expire;
   - cap 4;
   - a block uninvites;
   - forged placement as a non-helper → refused;
   - `host_profile_id` stored and surviving restart;
   - migration #7 on a fresh DB and on one at #6 (the migration-list assertions read the module).
6. `npm test` and typecheck green.
7. `npm run e2e:helpers` (`HELPERS_PORT` 2692, desktop A owner + Pixel 7 touch B, `launchBrowser`)
   passes twice in a row, **five checks**:
   1. A invites B from the Home panel; B accepts by touch.
   2. B places a chair inside and a picture on A's wall. A sees both, with "Added by B".
   3. B's roof on A's house is refused with the reason shown.
   4. A stops calling it home, then removes the wall holding B's picture. Both go on both clients,
      and B gets the notice.
   5. Restart: the relation and the chair persist; A removes the chair; zero console errors.

---

### Brief RD — Room drag and "Floor this room", S-M

**Goal.** A whole room in one drag; a floorless house floored with one tap. Every piece is an
ordinary server-validated placement.

**Scope in.**
1. **`planRoom(start, end, wallKind, doorSide, floors)` in `dragPlan.ts`:**
   - walls round the outline, reusing `planRun`, with corners once;
   - one doorway on the chosen side (Rotate cycles the side);
   - floors via `planRect` when any wall would be propped, or when the Floors checkbox is on;
   - the plan is capped at 16 pieces. Beyond that the plan is empty and the drag shows "Too big for
     one drag — 5 x 4 at most with floors".
2. **Order:** walls first, floors last, each re-validated at send by the cycle 04 queue. The same
   refusal policy, the same bucket, one undo step.
3. **`floorThisRoom(index, me, p)`:**
   - the owner-only room (as `houseFor`) containing the player;
   - the missing floor tiles at the house level;
   - offered in the status strip only when tiles are missing and every boundary wall is yours.
4. **UI:** Room in the mode toggle (dock and landscape strip), the Floors checkbox, the status-strip
   action.

**Scope out.** Server or protocol changes; rooms larger than the cap; L rooms; walkable implied
floors (`walkSurfaceAt` unchanged).

**Acceptance criteria.**
1. `client/test/roomDrag.test.ts`, planning:
   - a 4x4 room gives 7 walls + 1 doorway, corners not duplicated, plus 4 floors only when propped
     or chosen;
   - Rotate moves the doorway to each side;
   - an oversized room gives the text and an empty plan;
   - on a 0.6 m slope all pieces get one level, walls are sent before floors, and each request is
     re-validated;
   - every request equals what the single ghost would send.
2. Same file, Floor this room:
   - a propped 4x4 with no floors plans 4;
   - with 2 floors it plans 2;
   - a room partly made of another owner's walls is not offered;
   - a full floor is not offered.
3. `npm test` and typecheck green. `e2e:drag` is untouched.
4. `npm run e2e:roomdrag` (`ROOMDRAG_PORT` 2693, desktop A + Pixel 7 touch B, `launchBrowser`) passes
   twice in a row, **three checks**:
   1. A (Room mode, flat ground) drags one room. The server holds 7 walls + 1 doorway; B sees them.
   2. B (touch) drags a room on a slope. All pieces are on one level and the floors are placed. A
      walks in up the steps and stands on the boards (server y).
   3. A in an older floorless propped hut taps **Floor this room**. The floors appear on both
      clients, A stands on the boards, and there are zero console errors.

---

### Brief LR — Joined L roofs, M

**Goal.** The roof tool puts one roof over an L-shaped house: two wings, a proper valley, continuous
eaves, the same tile courses. Every other shape keeps today's rectangle roofs, with a hint.

**Scope in.**
1. **`RoofParams`** gains an optional `outline`: an L only, 6 corners, a 0.5 m grid, a compact
   string, wings ≥ 2 m, equal pitch, ridge height from the wider wing. Old params are unchanged and
   valid. `parseRoofParams` caps and fuzz-safety.
2. **New `detectRoofOutline`** next to `findRoofSpan`. `roofEdgesSupported` per outline edge (≥ half
   walled on ≥ 5 of 6 edges, porch allowed). Owner-only supports, unchanged.
3. **New `footprintPartsOf(p)`** (two rectangles for an L, one otherwise), used by:
   - the roof clash rule;
   - `enclosureAt` cover collection;
   - the homes room.

   `footprintOf` returns the bounding box, as before, for everything else.
4. **`meshes2.ts`:** an L generator. Two gable or hip wings with a valley pair, tile courses clipped
   per facet, caps on ridges and valleys, the eave line equal to the rectangle roofs. The town kit
   is untouched.
5. **`actions.ts` roof aim:** the L first, else the rectangle; the hint "One roof covers rectangles
   and L shapes".

**Scope out.** T/U shapes, legacy tile migration, helper roofs.

**Acceptance criteria.**
1. `shared/test/roofOutline.test.ts`, detection and params:
   - L outlines in four orientations and both chiralities are detected;
   - T and U fall back to the rectangle;
   - per-edge support;
   - params round-trip, fuzzed malformed params are refused, and old rectangle params validate
     unchanged.
2. Same file, the notch:
   - `footprintPartsOf` gives two parts;
   - `enclosureAt` at a point in the notch (outside the L) returns null;
   - inside each wing it returns the L room;
   - `houseFor` accepts an L under one roof, with the doorway on any outer wall.
3. `client/test/roofOutline.test.ts`:
   - facets meet within 1 mm at valleys and ridges;
   - the eave line equals the rectangle roofs';
   - corner heights match `roofRise`;
   - triangles ≤ two separate roofs of the same wings.
4. All existing roof, roofs-attach and built-interior tests green and unchanged. `npm test` and
   typecheck green.
5. **One check added to `e2e:roofs`** (passes twice in a row with the existing checks unchanged): A
   builds an L (walls staged through the server path) and roofs it in one click; B sees one roof
   piece.
6. Screenshots of the L house before and after (four rotations, day and night), plus the
   built-interior cutaway inside an L and in the notch outside it.

---

### Brief FP — Finishing pass (overlay look, plinths, fire ring), S

**Goal.** The things players look at most while building read as finished.

**Scope in.**
1. **`BuildableOverlay.tsx`**, marker style and density only. Classes and rules are unchanged.
   - Buildable: a faint warm tint, no visible grid.
   - "Clear first": a soft hatch.
   - Protected: sparse muted dots at the edges of a protected area only.
   - Too steep: one amber outline.
2. **`Foundations.tsx`:** coursed fieldstone and a capstone on the plinth, and stone steps with worn
   edges, all visual.
   - Plinth extents, step count, positions and **tread tops are unchanged** (they come from shared
     `doorStairsOf` and match `walkSurfaceAt`).
   - Triangles ≤ 1.5 x today per foundation.
   - No landings (cut: it would need a shared rule change).
3. **`PROJECT_SITES.fireRing`:** a spot visible from the default camera, inside ground where
   building is refused and clear of every path and walk line. Otherwise use the collider fallback,
   and say so. Update the frozen `fireRing` entry in `workshopProjects.test.ts` (that entry only).

**Scope out.** Cleared trees on the map and baked shade (done in cycle 03 QA); any rule change.

**Acceptance criteria.**
1. `client/test/overlayMarks.test.ts`: the cell classes are identical to cycle 04's sample points,
   and the marker instance count for a fixed scene is ≤ 40% of before.
2. `client/test/foundationLook.test.ts`:
   - plinth extents and step count unchanged;
   - every rendered tread top equals `doorStairsOf` / `walkSurfaceAt` within 0.01 m;
   - triangles ≤ 1.5 x before.
3. `workshopProjects.test.ts` is green with the moved site. It additionally checks the site's screen
   projection from the Waterfront spawn at the default camera, or the collider fallback.
4. Screenshots in `docs/screenshots/finish/`, before and after:
   - the overlay on a slope and near a path, on desktop and phone;
   - a propped house's plinth and steps by day and night;
   - the fire ring from the default camera.

   Review bar: quieter, warmer, nothing reads as a debug layer.
5. `npm test` and typecheck green. No browser suite.

## Regressions QA must watch

| Brief | What could break | Where to look |
|---|---|---|
| MD | Old-land heights, nature ids, clearable set, saved pieces, the shoreline, the map, perf | `shared/test/margins.test.ts` hashes, `e2e:terrain` (slopes and tree clearing), `e2e:homes` / `e2e:posthouse` (Residential), `e2e:doors`, `e2e:acceptance`, `server-integration` (new hash), `npm run perf:baseline`, a restart of a cycle-04 data dir (pieces and cleared plants identical) |
| HP | Every placement and removal; slopes; homes; caps; the migration list | `e2e:build`, `e2e:build2`, `e2e:terrain`, `e2e:roofs`, `e2e:drag`, `e2e:homes`, `e2e:homedoor`, `e2e:combined` (migrations read from the module, restart) |
| RD | Single and Line/Area drags, undo, slopes, the phone strip | `e2e:drag`, `e2e:terrain`, `e2e:phone`, `e2e:roomdrag` |
| LR | Rectangle roofs, roof attach, cutaway, homes qualification | `e2e:roofs`, `e2e:build2`, `e2e:built-interiors`, `e2e:homes` |
| FP | Overlay readability, foundations and steps, Workshop outcomes | `e2e:terrain`, `e2e:phone`, `e2e:activities` (projects), screenshots |

## After cycle 05 — the backlog in order (the loop pauses here)

| # | Item | Type | Why it is here |
|---|---|---|---|
| 1 | Workshop finale: glaze colours (deferred cycle 05 #5) | new feature | Closes the Workshop arc; lock check and `setUnlocked()` as separate functions; profile-age env 0 in existing suites. |
| 2 | Cove Meadow stage 2: meadow nature with its own seeded list and id prefix, lamps along the trail | update | Stage 1 is bare by design; old nature ids must never shift. |
| 3 | Stairs engine (stage 1) behind `BUILD_UPSTAIRS`, then walking upstairs (stage 2) | update | Level-0 equivalence property test; Unstuck from level 1. |
| 4 | Doors that close, stage 1 (no latch) | update | After the stairs engine; D6 constraints (exit never depends on interaction). |
| 5 | Helpers stage 2: helper roofs and helper ground pieces on propped houses | new feature | Needs a shared-roof / shared-foundation rule that keeps "nobody griefed out of their own pieces". |
| 6 | Pickups and hidden discoveries can be walled off | maintenance | Existing hole from cycle 04 G; measure, then a ring rule or larger margins. |
| 7 | House 4: the Seed House with garden plots | new feature | Post House checks (footprint, terrain pad, door width) and G margins. |
| 8 | Finer build culling | performance | Measure with the meadow, overlay and drag ghosts in the scene. |
| 9 | Rain, stage 1 | update | The same weather in every instance; perf baseline before and after. |
| 10 | T/U roofs; legacy roof tile migration | update / maintenance | After L roofs have been in use. |
| 11 | A second new-land patch | new feature | Only if the meadow fills; same bit-identical method and frozen nature. |
| 12 | World-wide online count across instances | update | A standing chore. |
| — | Adaptive quality; real Postgres / Supabase verification | — | **Needs the owner** (real devices; hosted infrastructure). |

## Needs the owner (unchanged)

- Real-device frame readings with the Settings meter.
- Whether to verify a real Postgres / Supabase instance.
