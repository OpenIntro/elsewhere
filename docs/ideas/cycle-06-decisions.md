# Cycle 06 — Vetting decisions

Date: 2026-11-29. Input: `cycle-06-proposals.md` (step 0 + five proposals + an "after cycle 06" list).
Read-only pass on the working tree with cycle 05 fully merged (FP, MD, RD, LR, HP; QA may still make
small fixes). No builds, tests, servers, browsers or git commands were run.

Format:
- every brief is S or M;
- at most two briefs touch the placement rules, and at most one each touches `actions.ts` and
  `BuildUi.tsx`;
- each brief has at most one small browser suite (≤ 5 checks), on ports 2694-2699;
- builders work in isolated worktrees and run only typecheck, unit tests and their own suite;
- one combined QA run uses the "Regressions QA must watch" table.

## Verdicts

| # | Proposal | Type | Size | Verdict |
|---|---|---|---|---|
| 0 | Split `building.ts` into modules | maintenance | S | **approved with changes** → Brief S0. Built and merged **first and alone**; the others branch from that merge. |
| 1 | Cove Meadow stage 2 | update | M → S | **approved with changes** → Brief M2: entrance, lanterns and flowers only; **no clearable meadow nature, no wider trail** |
| 2 | Helpers stage 2 | new feature | M → S-M | **approved with changes** → Brief H2: helper furniture on the owner's floors in propped houses; **helper roofs cut** |
| 3 | Workshop finale: glaze colours | new feature | M | **approved with changes** → Brief GZ |
| 4 | Stairs engine, stage 1 (flag off) | update (engine) | M | **approved with changes** → Brief SE |
| 5 | L roofs that look right | update | S | **approved with changes** → Brief LL: mesh look only; **Rotate (`mainWing`) deferred** |

Six briefs: S0 alone, then five in parallel. Placement-rule editors are H2 and GZ only. `BuildUi.tsx`
is edited by GZ only; `actions.ts` by nobody. No migration (next free stays **#8**).

## Evidence and reasoning

### 0. Split `building.ts` — approved with changes (S0)

Checked:
- `shared/src/building.ts`: 2,540 lines; imports l.29-43.
- Module-level state:
  - `zonesFor = new Map<MarginSet, Zones>()` l.777, keyed by the **identity** of the margin-set
    objects;
  - `buildingName` l.778, built at load from `BUILDINGS`;
  - the lazy `natureAll` / `natureClearable` l.1674;
  - catalog constants built at load (`PIECES` via `def()`, `WALL_KINDS`…).
- `shared/src/helpers.ts`: imports only types from `./building.js`, while `building.ts` imports
  values from `helpers.ts`. The cycle is type-only today, so safe.
- `homes.ts` and `buildEnclosure.ts` import values from `./building.js` and use them only inside
  functions.
- Tests mock nothing in building (only `standUp.test.ts` and `netRejoin.test.ts` use
  `vi.mock` / `spyOn`, elsewhere).

**Is a pure move behaviour-neutral?** Yes, under four conditions the proposal did not state:
1. **Caches stay with their keys.** `zonesFor`, `BUILD_MARGINS`, `NATURE_MARGINS` and every
   margin-set constant move into the **same** module (`protected.ts`). ES modules are singletons,
   so identity-keyed caches keep working as long as nobody copies or re-creates a margin object
   (forbidden). The nature caches move together into `clearing.ts`.
2. **No top-level evaluation across a cycle.**
   - Function declarations are hoisted, so cross-module calls inside functions are safe even in an
     import cycle (geometry ↔ roofs will be one).
   - A module's **top-level** code (catalog tables, `WALL_KINDS`, `FOUNDATION_KINDS`,
     `buildingName`) may only use bindings from modules earlier in a strict order with no cycle.
   - Arrow-function `const`s used across a cycle must become function declarations (the only
     permitted body-shape change).
3. **The barrel exports exactly today's names.** Private helpers that become cross-module exports
   would leak through `export *`. The barrel `shared/src/building.ts` therefore uses **explicit
   named re-exports** of today's list, and the submodules' internal exports are not re-exported.
4. **Nobody outside `shared/src/building/` imports a submodule directly** this cycle, so
   evaluation order always starts at the barrel. A test also imports each submodule first, in a
   fresh module graph, to catch temporal-dead-zone errors.

It must branch from cycle 05's final QA commit. A QA fix that lands after the branch is re-applied in
the moved code by the S0 builder before merging.

### 1. Cove Meadow stage 2 — approved with changes (M2)

Checked:
- `shared/src/world/nature.ts`: `BUSHES` / `ROCKS` / `TREES` l.153-155; `staticObstacles` l.52-63
  includes every `DECOR_OBSTACLES` entry; `natureNeutral` skips l.56/71.
- `shared/test/meadow.test.ts`: l.285-286 compare **whole** `ROCKS` / `BUSHES` lists with
  `toEqual`; l.290-291 pin `sha(JSON.stringify(DECOR))`.
- `shared/test/margins.test.ts` l.334-341: clearable counts `{tree 120, rock 18, bush 125}` and a
  sha of all clearable ids.
- Rocks have colliders (`COLLIDERS`).

Findings:
- **Appending meadow bushes and rocks breaks three existing tests** (the whole-list `toEqual`, the
  clearable counts, the clearable sha). The committee's "first N entries" holds only in a *new*
  test.
- **Meadow rocks would land on live pieces.** Players have built on the meadow since cycle 05.
  Deterministic meadow nature cannot know where, so rocks (which collide) could appear inside
  someone's house or across a doorway — a trap risk — and bushes would sit inside rooms.
- Hiding nature under pieces would need a new rule in the clearing module, a third rules editor.
- **Missed:** gateposts and lanterns added to `decor.ts` would join `DECOR_OBSTACLES`, which nature
  generation uses. That **shifts every later old nature id**, and changes the pinned `DECOR` sha.
- **Missed:** a wider trail widens a protected path band over ground players may already have built
  on. Existing pieces stay valid, but a gravel path would run under houses.

So M2 is the inviting part only, with no new obstacles to building:
- gateposts and five lanterns from a new `MEADOW_DECOR` list in `meadow.ts` (not `decor.ts`), placed
  inside the **existing** protected bands of the cycle 05 trail and signpost, with colliders
  appended to `COLLIDERS`;
- wildflower drifts, render-only, hidden client-side where a piece stands.

The meadow's buildable area is unchanged (100% of cycle 05's measured figure, well above the 90%
floor). Clearable meadow nature waits for a cycle that can own the clearing rules (after S0, as
`clearing.ts`), with a "covered by a piece" rule.

### 2. Helpers stage 2 — approved with changes (H2)

Checked: `shared/src/helpers.ts` (`helperMayPlace`, `HELPER_ROOF_KINDS`, `mayRemove`,
`helperHomeAt`); `shared/src/building.ts` l.2470-2540 (`restsOn`, `notYourSupport`,
`helperWorkUnder`, `homePropped`, `helperUnderOthers`, `removalPlan`) and `supportsOf` l.1117 ff.;
`shared/src/homes.ts` (`no_roof`: a home needs "a roof of your own"); `server/src/building/index.ts`
l.237-240 (`helping` = homes of owners who invited you), l.572-574 (removing an occupied seat is
refused, but a cascade stands sitters up).

**The roof half cannot work as designed (defect).**
- A helper may build only inside an existing **home** of the inviter (`helperHomeAt` over
  `helping`).
- A home exists only if the house has the **owner's own roof** (`houseFor` → `no_roof`).
- So a helper's roof could only go on a house that is already roofed by the owner, where it would
  clash. If the owner removes their roof, the home clears and the helper loses access.
- "Put the roof on" is therefore unreachable. Making it reachable (helping on a non-home house, or
  homes accepting a hosted roof) is where the hard-limit questions start: a helper removing their
  own roof would clear the owner's home (home lost by a helper's action), unless the helper is
  pinned (griefed).

Those rules need a design cycle of their own. **Helper roofs are cut**, and the owner stays the one
who closes a house.

What stays is the common case stage 1 barred: furniture on the owner's floor tiles in a **propped**
house. The no-grief argument, checked against cycle 05's code:
- **Owner → helper.** The owner's floor counts as the support of the helper's ground furniture, for
  pieces with `hostId` only. `removalPlan` already cascades other owners' dependents, whatever the
  home status. Occupied helper seats in a cascade are stood up (l.574). The owner is never pinned.
  The host still removes any hosted piece (`mayRemove`).
- **Helper → own pieces.** Nothing rests on helper furniture except that helper's own table-tops
  (others get `helper_support`, and the owner gets `OWNER_ON_HELPER_TEXT`). The helper can always
  remove top-down.
- **Home.** Untouched: still the owner's walls, doorway and roof. A helper cannot affect whether
  the home exists.

### 3. Glaze colours — approved with changes (GZ)

The cycle 05 conditions hold in the proposal. Two additions:
- **Missed: the age rule would break existing *unit* tests, not just suites.**
  `server/test/activities.test.ts` and `workshopMore.test.ts` finish stages with fresh profiles. So
  the service option defaults to **0 when not given**. Only `server/src/env.ts`
  (`WORKSHOP_MIN_PROFILE_AGE_MINUTES`, default 30) feeds 30 in production. The existing suites that
  complete stages (`e2e:activities`, and `e2e:combined` for safety) get the env line `=0`.
- **Farming:** the rule raises the cost (a guest farm must wait 30 minutes per profile and stays
  under the daily contribution limit and the distinct thresholds). It does not make farming
  impossible. README says so plainly.

### 4. Stairs engine, stage 1 — approved with changes (SE)

Checked:
- `shared/src/collision.ts` (326 lines).
- `pieceColliders` l.582-584 returns `[]` for any level ≠ 0, so `levels.ts` must derive upper-level
  colliders from `PIECES[kind].colliders` itself, without editing the rules.
- `server/src/rooms/WorldRoom.ts` `handleMove`.
- `server/src/building/index.ts` `unstuck` l.590 (Unstuck lives in the building service, so SE owns
  that one function).
- SU's cycle 04 approach: a recorded fixture of 1,000 moves.

Findings:
- **There is no `stairs` piece kind**, so `stairsTransition` cannot read stairs from the piece
  index without a catalog edit. In stage 1 it takes an explicit `StairsPlacement[]` (test fixtures);
  stage 2 adds `stairsOf(index)` from the catalog.
- Consequently even with the flag **on**, production has no stairs, so nobody reaches level 1. With
  the flag off, the level branch is never entered and `level` stays 0.
- **Equivalence:** the proposal's 20,000-move live comparison of `resolveMovement(f,t,r)` against
  `resolveMovement(f,t,r,0)` is circular once one delegates to the other. Use SU's method, scaled:
  before any edit, record a committed fixture of 2,000 moves (inputs and outputs) plus a sha256 of
  the outputs of 20,000 seeded moves. After the change both must match exactly.

What stage 2 needs, so this stage is not wasted (the API is shaped for it now):
- a `stairs` catalog piece and its placement rule (in `catalog.ts` / `validate.ts`);
- `stairsOf(index)`;
- `walkSurfaceAt` delegating upper levels to `levelSurfaceAt`;
- client prediction with a level;
- one NavGrid per storey, joined at stairs;
- remote y per level;
- the built cutaway by storey;
- seats upstairs;
- refusing removal of stairs or floors with someone on them.

### 5. L roofs that look right — approved with changes (LL)

Checked: `parseRoofParams` l.458-485 and `roofParamsString` l.487-490.

**Committee assumption half-true.** The parser does not reject unknown keys, but it **drops** them:
the returned object has only known fields, and `roofParamsString` writes only those. A `mainWing`
bit would be stripped wherever params are normalised and stored, so it would never persist.
Supporting it is a `parseRoofParams` / `RoofParams` edit, a third rules editor this cycle. So
**Rotate on an L is deferred** (to stairs stage 2's rules cycle or T/U roofs). LL is the mesh look
only: course curve, eave kick, and a proper hip/valley at the outer corner. Params, heights and
eave line are unchanged.

## Post-split layout (all briefs after S0 use these names)

The barrel `shared/src/building.ts` keeps the public API. Submodules go in `shared/src/building/`:

| Module | Holds |
|---|---|
| `catalog.ts` | kinds, `PIECES`, categories, variants, `PieceDef` and related types |
| `geometry.ts` | `footprintOf`, mounts (`mountCentre`, `WALL_HALF`…), `pieceColliders`, `pieceTop`, `yawOfRot`, `snapToGrid`, `footprintSamples` |
| `roofs.ts` | `RoofParams`, parse / serialize, `roofRise`, outline, `footprintPartsOf`, `roofEdgesSupported`, `findRoofSpan`, `detectRoofOutline`, `roofSpanAt`, `roofTargetAt` |
| `pieceIndex.ts` | `PieceIndex` (not `index.ts`, to avoid confusion with the barrel) |
| `protected.ts` | margins, the zone builder and its cache, `buildableAt`, `buildableAtWith` |
| `support.ts` | `supportsOf`, `directDependents`, `cascadeRemoval` |
| `foundation.ts` | `groundRange`, `foundationBase`, `foundationOf`, `doorStairsOf`, `FOUNDATION_KINDS` |
| `walk.ts` | `walkSurfaceAt` |
| `validate.ts` | `validatePlacement`, `autoLevel`, `PlacementContext`, `PlacementResult`, `refusalText` |
| `helperRules.ts` | `restsOn`, `notYourSupport`, `helperRefusal`, `helperWorkUnder`, `homePropped`, `helperUnderOthers`, `removalPlan` |
| `clearing.ts` | nature clearing (`clearableNature`, `treeKeptFor`, `validateClear`, `natureBlocking`, `canRegrow`, `clearCost`) |
| `seats.ts`, `run.ts` | seats; `stackOnto`, `nextInRun` |

S0 may move a function to break an evaluation cycle, but must publish the final map in
ARCHITECTURE. Later briefs name **functions**; the module is wherever S0 put them.

## Ownership

**Function-level splits (the only shared code files):**

| File | H2 | GZ | SE |
|---|---|---|---|
| `shared/src/building/support.ts` | `supportsOf` (helper-floor rule) | — | — |
| `shared/src/building/helperRules.ts` | all | — | — |
| `shared/src/building/validate.ts` | the helper branch of `validatePlacement` | one new first statement of `validatePlacement` (`variantLock` check) | — |
| `shared/src/building/catalog.ts` | — | four variant entries with `unlockedBy` | — |
| `server/src/building/index.ts` | — | new `setUnlocked()` + unlocked set in the first snapshot chunk | `unstuck` (level reset) |

**Whole files:**

| Owner | Files |
|---|---|
| **S0** | `shared/src/building.ts` (→ barrel), new `shared/src/building/*.ts`, new `shared/test/buildingApi.test.ts`, ARCHITECTURE module map |
| **M2** | `shared/src/world/meadow.ts` (`MEADOW_DECOR`), `shared/src/world/colliders.ts` (append `MEADOW_DECOR` colliders), `client/src/world/Nature.tsx` (meadow flowers), `client/src/world/Lamps.tsx` (lantern halos), a new client meadow decor component, new `shared/test/meadowDecor.test.ts`, new `scripts/e2e-meadow2.mjs`, `docs/screenshots/meadow/` |
| **H2** | `shared/src/helpers.ts`, new `shared/test/helpers2.test.ts`, new `server/test/helpers2.test.ts`, new `scripts/e2e-helpers2.mjs` |
| **GZ** | `shared/src/activities.ts` (append project 7), `server/src/activities/index.ts`, `server/src/env.ts` (one variable), `client/src/build/BuildUi.tsx` (style swatch only), the piece materials/colour table, `scripts/e2e-activities.mjs` + `scripts/e2e-combined.mjs` (one env line each), new `shared/test/glaze.test.ts`, new `server/test/glaze.test.ts`, new `scripts/e2e-glaze.mjs` |
| **SE** | new `shared/src/levels.ts`, `shared/src/collision.ts`, `server/src/rooms/WorldRoom.ts` (`handleMove` and the join/resume function), `server/src/rooms/schema.ts` (append `level`), `server/src/env.ts` (one variable, appended after GZ's), new `shared/test/levels.test.ts`, new `shared/test/levelEquivalence.test.ts` + fixture, new `server/test/upstairs.test.ts` |
| **LL** | `client/src/build/meshes2.ts` (the L generator only), new `client/test/lRoofLook.test.ts`, `docs/screenshots/build/house-L-*` |

**Shared files:**
- **`shared/src/protocol.ts`:** append-only. GZ adds `S2C.buildUnlocked` and the `locked` refusal;
  SE appends `level` to `PlayerStateView`.
- **`server/src/env.ts`:** one appended variable each (GZ, SE).
- **`package.json` and `scripts/e2e-all.mjs`:** one line each (M2 `e2e:meadow2`, H2 `e2e:helpers2`,
  GZ `e2e:glaze`).
- **`scripts/lib/**`:** additive helpers only.
- **README / ARCHITECTURE:** own paragraphs only.

**Ports:** M2 2694, H2 2695, GZ 2696. SE and LL have no suite.

**Merge order:**
- **S0 alone**: merge, then QA runs the full gate once.
- Then branch the rest from that commit and merge **LL → M2 → SE → H2 → GZ**. The engine lands
  before the two rules editors, so their runs cover it with the flag off; GZ goes last as the second
  rules editor.

**Common rules:**
- Real multiplayer only; server-authoritative.
- Player text: sanitize + filter + caps; refused while chat-muted; rate-limited; reportable.
- Procedural assets; desktop and phone; zero console errors.
- "Twice in a row" means two consecutive green runs.
- No AI or model names.

---

### Brief S0 — Split `building.ts` into modules (no behaviour change), S

**Goal.** The 2,540-line rulebook becomes the submodules in the layout table, behind a barrel with
exactly today's public API, and nothing changes for anyone.

**Scope in.**
1. Before touching code, record the export snapshot: sorted names and kinds (function, class,
   const, type/interface) of `shared/src/building.ts`, and of `@elsewhere/shared` as a whole.
2. Move code into the layout above, keeping these intact:
   - **bodies byte-identical**: the only allowed change is turning an arrow `const` used across an
     import cycle into a `function` declaration with the same body;
   - **caches with their keys**: `zonesFor` with the margin sets in `protected.ts`, the nature maps
     in `clearing.ts`;
   - **top-level initialisers only from earlier modules** in a strict order.
3. `shared/src/building.ts` becomes explicit named re-exports of today's list (no `export *`).
   `helpers.ts` keeps type-only imports from the barrel.
4. Nothing outside `shared/src/building/` imports a submodule.

**Scope out.** Any behaviour, signature, name or export change; tests other than the new one.

**Acceptance criteria.**
1. `shared/test/buildingApi.test.ts` asserts that the export snapshots (building barrel and
   `@elsewhere/shared`) equal those recorded before the move.
2. The same file: for each submodule, a fresh module graph (`vi.resetModules()`, then a dynamic
   import of that submodule first) loads without throwing. `zonesFor` returns the same object for
   repeated `buildableAt` calls (cache identity).
3. Body identity (a script in the PR description, not committed): for every function in the old
   file, the whitespace-normalised source equals the moved source. Differences are listed and may
   only be the arrow-to-function changes.
4. Every existing test file passes **unchanged**. `npm run typecheck` and `npm run build` are green.
   The client production bundle is within ±1% of before.
5. ARCHITECTURE "Player building" carries the module map.
6. Builder runs `e2e:build2` and `e2e:terrain` once; QA runs the full `e2e:all` once before anyone
   branches.

---

### Brief M2 — Cove Meadow stage 2 (an inviting entrance), S

**Goal.** The meadow reads as a place you are invited into: fieldstone gateposts at the trail head,
five lanterns along the trail that glow from dusk, and wildflower drifts in the meadow's own colours.
No new obstacles to building; nothing existing moves.

**Scope in.**
1. `MEADOW_DECOR` in `meadow.ts`: two gateposts and five lantern posts.
   - They are placed only inside ground that is **already** protected (the cycle 05 trail's band
     and the signpost's margin), so no buildable cell is lost.
   - Their colliders are appended to `COLLIDERS`.
   - It is **not** in `decor.ts`, so `DECOR`, `DECOR_OBSTACLES` and the nature lists are untouched.
2. Lantern glow by `lightsShouldBeOn`, as halos only (no new point lights).
3. Wildflower drifts: instances in the existing flower mesh, render-only, never collide, never
   block placement. Hidden client-side where a piece's footprint covers them.
4. The trail polyline and width are unchanged.

**Scope out.** Clearable meadow bushes or rocks, a wider trail, any rules change.

**Acceptance criteria.**
1. `shared/test/meadowDecor.test.ts`, nothing moves:
   - every `MEADOW_DECOR` footprint lies where `buildableAt` already refused building at the
     cycle 05 commit (checked against the trail / sign bands);
   - the buildable-cell count of the meadow is unchanged;
   - `TREES` / `ROCKS` / `BUSHES` / `DECOR` are unchanged (the existing `meadow.test.ts` and
     `margins.test.ts` pass unchanged);
   - the trail-head-to-north-tip flood fill still passes with the new colliders;
   - lanterns and gateposts keep the walking line clear (≥ 0.9 m free width beside each post).
2. `npm test` and typecheck green. `npm run perf:baseline`: at the meadow view, whole-frame
   triangles ≤ +2% and calls ≤ +2 draw calls; other views unchanged within the existing tolerance.
3. `npm run e2e:meadow2` (port 2694, desktop A + Pixel 7 touch B, `launchBrowser`) passes twice in a
   row, **three checks**:
   1. Both clients report the gateposts, 5 lanterns and the flower count in `snapshot()`, and after
      dusk (server time) the lanterns glow.
   2. A walks the trail by click-to-move from the gateposts to the north tip with no correction.
      B builds a crate on a flower drift, and the flowers under it are hidden on both clients.
   3. Zero console errors.
4. Screenshots (`docs/screenshots/meadow/`): the entrance, the trail and the field, day and night,
   desktop and phone. Review bar: inviting, the island's palette, uncluttered.

---

### Brief H2 — Helpers stage 2: furnish propped houses, S-M

**Goal.** An accepted helper can furnish the owner's floors in a house on a stone foundation (the
common case stage 1 barred). Roofs stay the owner's.

**Scope in.**
1. **`helperMayPlace`:** a ground-level non-structure piece whose footprint stands on the owner's
   floor tiles is allowed in a propped house. Bare slope in a propped house is still refused
   (`helper_propped`). `HELPER_ROOF_KINDS` is unchanged (roofs refused).
2. **`supportsOf`:** for a piece with `hostId` (and for the probe of a helper placement) at level 0
   and not structural, the owner's floor tiles under it are its supports. **No change for any piece
   without `hostId`.**
3. **The helper branch of `validatePlacement`** passes those supports to `helperMayPlace`.
4. No server change. `host_profile_id` is already set from the validation result. The cascade
   (`removalPlan`) and stand-up-on-cascade (server l.574) already cover the new edge.

**Scope out.** Helper roofs (see findings); helper ground walls or floors; anything about homes.

**Acceptance criteria.**
1. `shared/test/helpers2.test.ts`, placement:
   - a helper's bed and rug on the owner's floor in a propped house → ok;
   - on bare slope in that house → `helper_propped`;
   - a helper roof → still `helper_roof`.
2. Same file, removal:
   - the owner removes the floor tile → the bed cascades;
   - the host removes a hosted bed after uninvite → ok;
   - a helper's lamp on the helper's own table → ok, and the helper removes them top-down;
   - the owner resting a piece on the helper's table → refused (`OWNER_ON_HELPER_TEXT`).
3. Same file, property test of 500 random sequences, now including floors and helper furniture:
   afterwards every player can remove every piece they own (top-down), every host every piece they
   host, and the home's qualification never changes because of a helper action.
4. The cycle 05 fixture of 2,000 placements validates identically, and `directDependents` gives
   identical results on it (no relations). All existing building, roof, slope, drag, helpers
   stage 1 and homes tests are green and unchanged.
5. `server/test/helpers2.test.ts`:
   - removing an owner floor whose helper chair is occupied stands the sitter up and removes both;
   - forged helper furniture on another player's floor → refused;
   - hosts survive restart.
6. `npm run e2e:helpers2` (port 2695, desktop A owner + Pixel 7 touch B helper; A's propped house
   with floors staged through the real server path) passes twice in a row, **four checks**:
   1. B places a bed and a rug on A's floor. A sees them, with "Added by B".
   2. A removes the floor tile under the bed. The bed goes on both clients, and B gets the notice.
   3. A uninvites B, then removes B's rug. It goes on both clients.
   4. Zero console errors.

---

### Brief GZ — Workshop finale: glaze colours, M

**Goal.** Project 7, "Glazes for the kiln", unlocks two glazed roof colours and two painted wall
colours for every builder. The Workshop's list ends with something to show on every street.

**Scope in.**
1. **`shared/src/activities.ts`:** append project 7 with `unlocks: { variants: [{ kind, variant }] }`.
2. **`catalog.ts`:** four new variants (house roof: sea-green, honey; wall kinds: sage, oxblood),
   flagged `unlockedBy: 'glazes'`.
3. **`validate.ts`:** a new **first statement** of `validatePlacement` that calls `variantLock(req,
   ctx.unlocked)` and returns `{ ok: false, reason: 'locked', label }`. `PlacementContext` gains an
   optional `unlocked` (append). Existing variants are never gated.
4. **`server/src/building/index.ts`:** a new `setUnlocked(ids)`; the unlocked set goes in the first
   snapshot chunk, plus `S2C.buildUnlocked` to every room instance. It is persisted from the
   project's `completed[]`, so no table is needed.
5. **`server/src/activities/index.ts`:**
   - completion of project 7 calls `setUnlocked`;
   - the profile-age rule counts only profiles at least N minutes old towards a stage's distinct
     contributors, using the profile's `createdAt`;
   - N comes from the service options, **default 0**;
   - `server/src/env.ts` `WORKSHOP_MIN_PROFILE_AGE_MINUTES` (default 30) feeds it in production;
   - README states what it does and does not prevent.
6. **Client:** the swatch locked state in `BuildUi.tsx` ("Made at the Workshop — stage n of 3"), and
   the colours in the materials table.
7. **Existing suites:** `e2e:activities` and `e2e:combined` get `WORKSHOP_MIN_PROFILE_AGE_MINUTES=0`
   in their server env (one line each, no check changed).

**Scope out.** New meshes, a currency, changes to projects 1-6.

**Acceptance criteria.**
1. `shared/test/glaze.test.ts`:
   - project 7 is last;
   - each locked variant is refused (`locked`, with text) and accepted with it unlocked;
   - **every pre-existing kind × variant validates identically with and without `unlocked`**
     (exhaustive).
2. `server/test/glaze.test.ts`:
   - completion unlocks in every room instance and survives a restart;
   - a forged locked placement is refused;
   - a late joiner gets the set;
   - a profile younger than N does not count as distinct, and does with N = 0;
   - the existing `activities.test.ts` and `workshopMore.test.ts` pass unchanged (default 0).
3. `npm test` and typecheck green.
4. `npm run e2e:glaze` (port 2696, desktop A + Pixel 7 touch B, `launchBrowser`; projects 1-6 played
   through with lowered `WORKSHOP_STAGE_*`, a raised `WORKSHOP_DAILY_CONTRIBUTIONS` and age 0)
   passes twice in a row, **three checks**:
   1. A and B finish project 7, and both palettes show the four swatches unlocked.
   2. B places a sea-green house roof, and A sees it in that colour. After a restart it is still
      unlocked.
   3. Zero console errors.
5. Screenshots: swatches locked and unlocked; a house in each new colour by day and night.

---

### Brief SE — Stairs engine, stage 1 (`BUILD_UPSTAIRS`, off by default), M

**Goal.** A level-aware movement engine, invisible to players, that stage 2 can switch on. With the
flag off the game is identical, and nobody can reach level 1 either way this cycle.

**Scope in.**
1. **New pure `shared/src/levels.ts`:**
   - `StairsPlacement` (a 2 x 3 m footprint rising one storey, as data);
   - `levelSurfaceAt(index, p, level)`;
   - `levelColliders(index, level)`, derived from `PIECES[kind].colliders` for that level's solid
     pieces (`pieceColliders` is level-0 only and is not edited);
   - `stairsTransition(stairs, from, to, level)`: the level changes only when a move crosses the
     stairs along its run;
   - upper-floor edges act as walls.
2. **`collision.ts`:** `resolveMovement` / `isWalkable` take an optional trailing `level`. With
   `undefined` / `0` they run exactly today's code; a separate exported function handles level ≥ 1
   (no new branch inside the level-0 loop).
3. **Server.**
   - `schema.ts` and `PlayerStateView`: append `level` (default 0).
   - `WorldRoom.handleMove`: only when `BUILD_UPSTAIRS` is on, the level comes from
     `stairsTransition` over the stairs list. Stage 1's list is empty in production; tests inject
     one. A claimed level is never trusted.
   - Join/resume keeps a saved level only when the flag is on.
   - `building.unstuck` sets level 0.
4. **`server/src/env.ts`:** `BUILD_UPSTAIRS` (default off).

**Scope out.** Any client change, a catalog stairs piece, `walkSurfaceAt` / `validatePlacement`
edits, navigation.

**Acceptance criteria.**
1. **Before any edit:** record `shared/test/fixtures/moves-level0.json` (2,000 seeded moves: inputs
   and outputs across the town, interiors, a fixture of built pieces and the meadow) and the sha256
   of the outputs of 20,000 seeded moves. `levelEquivalence.test.ts` asserts both match exactly
   after the change (every float), with and without an explicit `level: 0`.
2. `shared/test/levels.test.ts`:
   - `levelSurfaceAt` on a two-storey fixture;
   - upper edges block;
   - level-1 walls block at level 1 and not at level 0;
   - `stairsTransition` along the run up and down, and the side of the footprint does not change
     level;
   - a level-0 micro-benchmark logged against the recorded baseline (fails only beyond +10%).
3. `server/test/upstairs.test.ts`.
   - With `BUILD_UPSTAIRS=1` and an injected stairs list:
     - a walk up reaches level 1 and down returns to 0;
     - a forged level claim, or a jump without stairs, is corrected;
     - Unstuck from level 1 gives level 0 at the Town Square;
     - reconnect resumes level 1.
   - With the flag off: level is always 0 for the same walk.
   - With the flag on and no stairs list (production): level is always 0.
4. `npm test` and typecheck green, with every existing test unchanged. QA runs `e2e:all` with the
   flag off.
5. ARCHITECTURE: a "Levels (stairs engine)" paragraph listing the stage 2 needs.

---

### Brief LL — L roofs that look right (mesh only), S

**Goal.** L roofs get the gable's course curve and eave kick on every slope, and a proper hip/valley
meeting at the outer corner, including on unequal wings.

**Scope in.** The L generator in `meshes2.ts` only. Same params, ridge heights, eave line and
footprint.

**Scope out.** Rotate / `mainWing` (deferred: it needs a `parseRoofParams` change); any change in
`shared/`; the roof tool.

**Acceptance criteria.**
1. `client/test/lRoofLook.test.ts`, for four orientations, two chiralities and unequal wings:
   - facets meet within 1 mm;
   - eave line and corner heights equal cycle 05's;
   - the outer corner has a hip and a valley edge meeting at ridge height;
   - triangles ≤ two separate rectangle roofs of the same wings;
   - old stored L params give the same ridge heights (a snapshot).
2. Before/after screenshots of the L house at four rotations, day and night, reviewed next to the
   rectangle gable.
3. `npm test` and typecheck green. No browser suite; QA runs `e2e:roofs`.

## Regressions QA must watch

| Brief | What could break | Where to look |
|---|---|---|
| S0 | Anything in the rules (module order, caches, exports); production bundle | the whole `npm test`, `e2e:all` once right after S0 merges, server boot from `dist` |
| M2 | Meadow walking line, perf, old nature/decor ids, night look | `e2e:meadow`, `e2e:meadow2`, `e2e:terrain`, `shared/test/meadow.test.ts`, `margins.test.ts`, `perf:baseline` |
| H2 | Every removal (support graph), seats in cascades, homes | `e2e:helpers`, `e2e:helpers2`, `e2e:build2`, `e2e:terrain`, `e2e:homes`, `e2e:drag`, `e2e:roomdrag` |
| GZ | Placement of every existing variant; Workshop counting; activity suites | `e2e:activities`, `e2e:combined`, `e2e:build`, `e2e:glaze` |
| SE | Movement for everyone (flag off); schema patch; resume; Unstuck | `e2e-player` (movement, reconnect), `e2e:acceptance`, `e2e:interiors`, `e2e:phone`, the load test (`load-clients.mts`, 40 clients, corrections 0) |
| LL | L roof look, cutaway clip on L | `e2e:roofs`, `e2e:built-interiors`, screenshots |

## After cycle 06 — in order

| # | Item | Note |
|---|---|---|
| 1 | Walking upstairs (stairs stage 2) | Needs SE. One of that cycle's two rules editors (stairs catalog piece, `walkSurfaceAt` → `levelSurfaceAt`); `BUILD_UPSTAIRS` on when green. Fold in **Rotate on L roofs** (`mainWing` in `roofs.ts`) only if that cycle's second rules slot is free; else item 8. |
| 2 | Pickups and hidden discoveries can't be walled off | S, `protected.ts`; measure first. |
| 3 | Meadow nature (clearable) with a "covered by a piece" rule | Needs `clearing.ts` ownership; the existing whole-list tests get an explicit, documented old-prefix filter. |
| 4 | Doors that close, stage 1 (no latch) | After stairs stage 2; D6 constraints. |
| 5 | Helper roofs (helpers stage 3) | Needs a design for helping on a not-yet-home house without letting a helper's removal clear the owner's home or pin the helper's roof. |
| 6 | House 4: the Seed House with garden plots | Post House checks; two different waterers; no owned plots. |
| 7 | Finer build culling | Measure with meadow decor, overlay and drag ghosts in the scene. |
| 8 | Rotate on L roofs; T/U roofs; legacy roof tile migration | One `roofs.ts` rules brief. |
| 9 | Rain, stage 1 | Same weather in every instance; perf before and after. |
| 10 | A second land patch | Only if the meadow fills. |
| 11 | World-wide online count | A standing chore. |
| — | Adaptive quality; real Postgres / Supabase | **Needs the owner.** |
