# Cycle 04 — Vetting decisions

Date: 2026-11-28. Input: `cycle-04-proposals.md` (6 proposals + a refreshed cycle 05 list).
Read-only pass on the working tree at `7a4d13a`, which includes tree removal and building on slopes
(both rewrote parts of `shared/src/building.ts`). Nothing was built, tested or launched. Cycle 03
QA may still make small fixes in the same files: builders rebase before merging.

Format as in cycle 03:
- every brief is S or M, and no two briefs own the same file (function-level ownership only in
  `server/src/rooms/WorldRoom.ts` and `shared/src/building.ts`, as stated);
- each brief has at most one small browser suite (≤ 5 checks, launched through
  `scripts/lib/gfx.mjs` `launchBrowser`);
- builders run only typecheck, unit tests and their own suite;
- one combined QA run uses the "Regressions QA must watch" table.

## Verdicts

| # | Proposal | Type | Size | Verdict |
|---|---|---|---|---|
| 1 | Drag to build: wall runs and floor rectangles | update | M | **approved with changes** → Brief D |
| 2 | Show where I can build | update | S | **approved with changes** → Brief O |
| 3 | More room to build: margins that fit the thing | update | S-M | **approved with changes** → Brief G |
| 4 | Help build my home, stage 1 (helpers) | new feature | M | **deferred** to cycle 05, first, with the cuts below |
| 5 | Things by your home's door: letterbox + guest book | new feature | M | **approved with changes** → Brief HD |
| 6 | Stand up without being pulled back | maintenance | S | **approved with changes** → Brief SU |

Five approved: one new feature, three updates, one maintenance item. Three of them (D, O, G) answer
the owner's "limited space, building should feel easy" directly. No migration: **#7 stays reserved
for helpers**.

**Why helpers waits one cycle:**
- It rewrites the support/removal rules in six places of `validatePlacement`, plus
  `roofEdgesSupported` and `foundationBase` (`shared/src/building.ts` l.1096, l.1226-1246, l.1303).
  The slope and tree work just rewrote that same code, and cycle 03 QA is still fixing it.
- It needs the build selection card and the remove logic (`BuildUi.tsx`, `actions.ts`), which
  Brief D owns this cycle.
- As written it has a hard-limit hole (below) that needs a schema column, so a careful migration #7.

Built first next cycle on a quiet `building.ts`, it is a clean M.

## Evidence and reasoning per proposal

### 1. Drag to build — approved with changes (Brief D)

Checked: `client/src/build/input.ts` (l.69 "mouse/pen: click places; touch: tap only aims"),
`client/src/player/input.ts` (l.369-371: a drag on the world pans the camera on **every** pointer
type), `shared/src/building.ts` (`foundationBase` l.1303 reads the owner's pieces already placed),
README rate limits (bucket 8 burst, 2/s, shared by place, remove, clear and edit).

Findings:
- **Missed: a drag pans the camera on desktop too**, not only on touch. A desktop press-drag in
  build mode is a camera pan today. So the Single / Line / Area mode toggle applies on **both**
  platforms. Single is exactly today's behaviour. In Line or Area mode, a left-button / one-finger
  drag on the ground plans the run, and the camera still pans with right or middle drag (desktop)
  and two fingers (touch).
- **Missed: on a slope a planned house's height depends on pieces placed earlier in the same
  drag.** `foundationBase` reads the owner's already-placed walls/floors. The plan fixes only
  kind / x / z / rot / level. Each request is re-validated at send time against the current index;
  the server decides `y` as today.
- **Server authority holds.**
  - Every piece is one ordinary `C2S.build`, validated by the server.
  - Rate limit, `BUILD_MAX_PER_PLAYER`, world cap, ban/build-ban and the block-relation rule all
    apply per piece.
  - A drag adds no message type and gets no batch privilege.
  - Undo of a drag is N ordinary removes through the same bucket.
- **Partial failure must be clean.**
  - Position refusals (`occupied`, `protected`, `nature`, `unsupported`, `steep`…) skip that cell
    and continue.
  - `rate_limited` waits for the server's `retryInMs` and resumes once, then stops.
  - Account or world refusals (`cap`, `banned`, `disabled`) stop the queue with the reason.
  - Esc, leaving build mode or disconnecting drops the rest.
  - Nothing already placed is rolled back automatically; Undo stays explicit.

### 2. Show where I can build — approved with changes (Brief O)

Checked: `buildableAt` (`shared/src/building.ts` l.736-764), `natureBlocking`, `foundationBase`,
`client/src/game/GameCanvas.tsx` (mounts `BuildLayer`, `BuildFoundations`).

Findings:
- `buildableAt` is the right shared predicate. Foundation height depends on a piece's footprint and
  the owner's pieces, so the overlay uses a reference 2 x 2 m footprint and labels this "about"
  (the ghost stays the authority). That is honest and matches the README.
- **File conflict resolved.** The proposal mounts in `GameCanvas.tsx` (wanted by HD) and adds a
  toggle to `BuildUi.tsx` (owned by D). Instead:
  - O mounts the overlay inside `BuildLayer.tsx`, which nobody else edits this cycle, as one
    line;
  - O exports `BuildOverlayToggle`;
  - D mounts the toggle in the ··· menu (interface below).

### 3. More room to build: margins that fit the thing — approved with changes (Brief G)

Checked:
- `PROTECTED_MARGINS` l.694-702 and the zone builder l.714-729 (one 2.2 m circle per interactable,
  whatever its kind).
- `buildableAt` l.736.
- Interaction radii: default 2.4 (`CONFIG.interaction.radius`), pickups 1.8, hidden discoveries 1.6,
  chairs 1.8; `shared/src/world/interactables.ts` l.155-199.
- Wall depth 0.24 m (l.298); player radius 0.4.
- `natureMaps` / `treeKeptFor` l.1562-1600, **which call `buildableAt`**.
- `client/src/activities/Outdoor.tsx` `PROJECT_SITES` and `shared/test/workshopProjects.test.ts`
  (checks that outcome footprints are not buildable).

Findings:
- **Correction: the proposed "sealing" test cannot pass as written, and the real safety rule is
  different.** A closed ring of walls just outside *any* margin encloses the thing, at 2.2 m today
  as much as at 1.0 m. What keeps an outdoor interactable usable is that the server checks only
  range and `sameSpace`, and `sameSpace` knows only the town's interiors. So a player outside a ring
  can still use the thing if they can stand within its radius. The binding rule per kind is:
  `margin + 0.12 (half wall) + 0.4 (player radius) + 0.2 (slack) ≤ interaction radius`.
  - With radius 2.4: margin ≤ 1.68. So **mailboxes, signs, inspect points and the newsstand go to
    1.6 m**, and **streetlights and lanterns to 1.0 m**.
  - **Pickups (radius 1.8) and hidden discoveries (1.6) cannot be reduced at all.**
  - Seats, doors, stations, keepers, the bell, archive, fountain, portal and runes stay at 2.2 m.
- **Existing hole the committee missed:** under today's 2.2 m margin a ring of walls already makes a
  pickup (2.2 + 0.52 > 1.8) or a hidden discovery unusable from outside. G records it as a
  measured backlog row; it does not widen margins this cycle.
- **Missed: margins also decide what can be cleared.** `natureMaps` (clearable bushes/rocks/trees)
  and `treeKeptFor` call `buildableAt`. A 0.7 → 0.5 m path margin would make path-verge bushes and
  trees clearable and change the owner-requested tree rule ("120 of 175"). G freezes clearability
  on the **old** margins (a `NATURE_MARGINS` copy), and a test pins the clearable counts.
- **Missed: the Workshop outcome sites rely on unbuildable land.** `workshopProjects.test.ts` asserts
  their footprints are not buildable. That test must stay green unchanged. If a site becomes
  buildable, G adds it as a protected box.
- Existing pieces: relaxing a rule never invalidates a stored piece, and nothing re-validates stored
  pieces at load. Confirmed.

### 4. Help build my home, stage 1 — deferred (cycle 05, first)

Checked: `shared/src/building.ts` l.855/879 (refusal texts), l.1096 (roof support owner check),
l.1226-1246 (mount, surface, upper-storey and slab supports: all `ownerId !== builderId`),
l.1303-1310 (`foundationBase` filters by owner), `PieceIndex.perOwner` (caps by owner, so a helper's
pieces already count against the helper).

**Hard-limit hole in the proposal.** The owner's right to remove helper pieces is tied to "in your
home". Suppose the home is cleared (the owner stops calling it home, or removes the roof). A helper
piece resting on an owner wall then blocks the owner's own removal: today's rule refuses removing a
piece others rest on. The owner would be griefed out of their own walls.

Binding for cycle 05:
- **The cascade does not depend on the home.** Any owner removing their own piece cascades
  dependents of other owners. Only helper pieces can be such dependents, under the amended D5 rule.
- **Migration #7 also adds `build_pieces.host_profile_id`**, the home owner a helper piece was placed
  for. The host may remove those pieces forever, whatever the home or relation status later.
- **Stage 1 cuts:**
  - no helper roofs (roof support and the homes room both read the owner's roof);
  - no helper ground pieces on a house with a stone foundation (`foundationBase` is per owner);
  - helpers may place only upper-storey walls and floors resting on the owner's walls, wall mounts
    on the owner's walls, table-tops on the owner's surfaces, and ground-level furniture inside the
    home room on unpropped houses.

### 5. Things by your home's door — approved with changes (Brief HD)

Checked: `shared/src/world/interactables.ts` (single `dynamicResolver` l.435), its registrants
(`server/src/building/index.ts` l.240, `client/src/build/sync.ts` l.250),
`server/src/rooms/WorldRoom.ts` `handleInteract` (range + `sameSpace` only), `server/src/homes/`
API (`get`, `list`, `wireFor`), `server/src/letters/`.

Findings:
- **Missed (raised in cycle 03, not carried over):** `sameSpace` knows only the town's interiors.
  A guest book "0.7 m inside the doorway" with a ~1.9 m radius could be signed through the wall from
  outside. The server requires the signer to be inside the owner-only home room (+0.3 m) or in the
  doorway band (door opening ± 0.6 m deep), or, if the spot fell back outside the door, in front of
  the door.
- **Simplified:** if `registerInteractableResolver` stays as a wrapper that sets a legacy slot
  consulted first, building's two registrations need **no edit**. HD therefore does not touch
  `server/src/building/index.ts` or `client/src/build/sync.ts`.
- **File conflicts removed:** HD does not edit `SimplePanels.tsx` (the "latest signatures" Home panel
  line is cut) and registers its door module from `server/src/homes/index.ts` (owned by HD), not
  from `services.ts`.
- The player-card route follows the cycle 03 ruling: same room instance, within chat proximity by
  server positions, the neutral refusal, no read / delivery / online signals.

### 6. Stand up without being pulled back — approved with changes (Brief SU)

Checked: `server/src/rooms/WorldRoom.ts` `handleMove` (seated branch:
`correction(..., reason: 'seated')` and return), `C2S.stand` registered without a rate limit,
`client/src/player/LocalPlayer.tsx` l.146 (`net.on(S2C.correction, applyCorrection)`).

Findings:
- Messages from one client arrive in order. So the snap more likely comes from (a) moves the client
  sent **before** its `stand`, whose `correction(seated)` arrives after the client has walked off,
  and (b) the client applying a correction whose `seq` is older than its stand.
- A server-only fix may not cover (b). SU reproduces first, in a server test **and** a pure client
  test of the correction handler. It may fix in `handleMove` (implicit stand) and/or in the client
  handler: ignore seated corrections with `seq` below the seq at which stand was sent.
- Either way unseated moves stay byte-identical.

## Interfaces between briefs

- **O → D (overlay toggle).** O exports `BuildOverlayToggle` (a small component) and
  `useBuildOverlay` (`{on, setOn}`, default on) from new `client/src/build/BuildableOverlay.tsx`. D
  mounts `<BuildOverlayToggle />` once in the dock's ··· menu, in both the full dock and the
  landscape strip. O merges before D. If D is ready first, D adds the mount line after rebasing.
- **WorldRoom.ts:** SU owns `handleMove`, HD owns `handleInteract`. Neither edits any other function
  of the file. SU merges before HD.
- **shared/src/building.ts:** only G edits it this cycle. G owns `PROTECTED_MARGINS`, the
  protected-zone builder, `buildableAt` and the margin source used by `natureMaps` / `treeKeptFor`.
  D and O only read it.

## File ownership

Everything not listed is read-only for all five.

| Owner | Files |
|---|---|
| **G** | `shared/src/building.ts` (only the functions named above), new `shared/test/margins.test.ts` |
| **O** | new `client/src/build/BuildableOverlay.tsx` (overlay, toggle, store, `snapshot().buildOverlay`), `client/src/build/BuildLayer.tsx` (one mount line), new `client/test/buildableOverlay.test.ts`, `docs/screenshots/build/overlay-*` |
| **SU** | `server/src/rooms/WorldRoom.ts` `handleMove` only, `client/src/player/LocalPlayer.tsx` (correction handling only), new `server/test/standUp.test.ts`, new `client/test/standUpCorrection.test.ts`, optional new `scripts/e2e-standup.mjs` |
| **D** | `client/src/build/actions.ts`, `client/src/build/input.ts`, `client/src/build/BuildUi.tsx`, `client/src/build/store.ts`, `client/src/build/build.css`, new `client/src/build/dragPlan.ts`, new `client/src/build/dragQueue.ts`, new `client/test/dragPlan.test.ts`, `client/test/dragQueue.test.ts`, new `scripts/e2e-drag.mjs` |
| **HD** | `shared/src/world/interactables.ts`, `shared/src/homes.ts` (append `doorSpots`), `server/src/homes/index.ts` + new `server/src/homes/door.ts`, `server/src/letters/**`, `server/src/rooms/WorldRoom.ts` `handleInteract` only, `client/src/game/GameCanvas.tsx` (one mount line), new `client/src/build/HomeDoor.tsx`, `client/src/build/homes.ts`, `client/src/ui/panels/LettersPanel.tsx`, `client/src/ui/panels/PlayerCard.tsx`, `client/src/activities/Panels.tsx` (export the guest-book view), new tests named below, new `scripts/e2e-homedoor.mjs` |

**Shared files:**
- **`shared/src/protocol.ts` and `shared/src/config.ts`:** append-only (HD).
- **`package.json`:** one line each (D `e2e:drag`, HD `e2e:homedoor`, SU `e2e:standup` only if it
  exists).
- **`scripts/e2e-all.mjs`:** one `SUITES` entry each, appended at the end.
- **`scripts/lib/**`:** additive helpers only.
- **README / ARCHITECTURE:** own paragraphs only.
  - D: the Controls rows for build mode, plus a "Drag to build" bullet.
  - O: a "Buildable land" bullet.
  - G: the "Where" bullet and a measurement line.
  - HD: the Letters and Homes paragraphs.
  - SU: one known-limitations line if any.

**Ports:** D 2677, HD 2678, SU 2679 (only if its suite exists).

**Merge order:** G → O → SU → D → HD.

**Common rules:**
- Real multiplayer only; server-authoritative.
- Player text: sanitize + filter + caps; refused while chat-muted; rate-limited; reportable.
- Procedural assets; desktop and phone; zero console errors.
- "Twice in a row" means two consecutive green runs.
- No AI or model names.

---

### Brief G — More room to build (margins that fit the thing), S-M

**Goal.** Build closer to small things and to paths, without making anything unusable and without
changing what can be cleared.

**Scope in.**
1. Per-kind interactable margins in the protected-zone builder:

   | Margin | Kinds |
   |---|---|
   | 2.2 m (unchanged) | `bench`, `chair` (and any seat), `door`, `station`, `keeper`, `bell`, `archive`, `fountain`, `portal`, `rune`, `pickup`, `hidden` |
   | 1.6 m | `mailbox`, `sign`, `inspect`, `newsstand` |
   | 1.0 m | `streetlight`, `lantern` |

   Any kind not listed keeps 2.2 m. The table lives as data next to `PROTECTED_MARGINS`. A unit test
   derives each value from the rule `margin + 0.72 ≤ radius` for every reduced kind.
2. Path margin 0.7 → 0.5 m. Spawn, landmarks, square, decks, buildings / aprons and water are
   unchanged. The 4 m block-relation rule is unchanged.
3. `NATURE_MARGINS`: a frozen copy of today's margins, used by `natureMaps` and `treeKeptFor`, so
   the clearable set is exactly as before.
4. If a Workshop outcome site (`PROJECT_SITES`) becomes buildable, add it as a protected box with
   label "the <outcome>".

**Scope out.** Widening any margin; the pickup/hidden ring hole (backlog row); spawn or landmark
margins; server code.

**Acceptance criteria.**
1. `shared/test/margins.test.ts`, the new margins:
   - each reduced kind is buildable at margin + 0.05 and refused at margin − 0.05 (one real
     interactable of each kind);
   - a bench at 2.1 m is refused;
   - a path is buildable at edge + 0.55 and refused at + 0.45.
2. Same file, usability: for every interactable of a reduced kind, a ring of walls at its new
   margin, on every side where the ground is buildable, leaves a walkable standing point outside
   the ring within the kind's interaction radius. Checked with shared collision (`isWalkable` with
   the ring as dynamic colliders) and `sameSpace`.
3. Same file, doors and routes:
   - every walk-in door's apron is still reachable from its nearest path when every buildable cell
     within 3 m of the path corridor is filled with walls (flood fill, the method of the door-seal
     sweep in `e2e:combined`);
   - every spawn point still reaches the Town Square under the same fill.
4. Same file, clearing unchanged: `clearableNature()` returns the same ids before and after (a frozen
   id list or count per kind in the test, trees 120 of 175), and `treeKeptFor` answers are
   unchanged for every tree.
5. Same file, measurement: the share of a 0.5 m grid over the island that is buildable, before and
   after, logged and asserted after ≥ before. The numbers go in README.
6. Existing tests unchanged and green: `shared/test/building*.test.ts`, `workshopProjects.test.ts`,
   `homes.test.ts`, `postHouse.test.ts`. Plus `npm test` and typecheck.
7. No browser suite.

---

### Brief O — Show where I can build, S

**Goal.** While building, the ground within build range is softly tinted:
- green: you can build here;
- muted terracotta: protected;
- light hatch: you could build here after clearing a bush, rock or tree.

It is quiet, toggleable and approximate (the ghost stays the authority).

**Scope in.**
1. `BuildableOverlay.tsx`.
   - One draw call: one instanced mesh of 0.5 m ground-hugging quads, or a terrain-following plane
     with a `DataTexture`.
   - Covers the disc of `BUILD_RANGE` around the player.
   - Rebuilt when the player moves more than 1 m, on a nearby piece or nature change, and at most
     every 250 ms.
   - Classes:
     - `buildableAt(p).code === 'ok'`, and a 2 x 2 m reference footprint's ground relief ≤ the
       foundation limit (1.5 m) → buildable;
     - otherwise, if the cell is blocked only by a clearable plant (`natureBlocking` with the
       cleared set) → "clear first";
     - else → protected.
   - Existing pieces are shown as they are (not tinted).
   - Mounted inside `BuildLayer.tsx`; visible only in build mode and when the toggle is on.
2. `BuildOverlayToggle` + `useBuildOverlay` (default on; per-viewer, remembered with try/catch
   storage) per the interface; `snapshot().buildOverlay = {on, cells, calls}`.

**Scope out.** Server code, block-relation zones, ghost changes.

**Acceptance criteria.**
1. `client/test/buildableOverlay.test.ts`:
   - cell classes at fixed points: a path, the square, near a bench, a door apron, a bush, a
     cleared tree, a 1.9 m relief slope, open meadow;
   - the cell class equals the shared predicates at those points;
   - one rebuild of the full disc takes under 25 ms in Node (logged and asserted).
2. `snapshot().buildOverlay.calls === 1` in build mode and `0` outside it. This is asserted in the
   component's debug section and checked once by QA.
3. Screenshots `docs/screenshots/build/overlay-*`: desktop day and night, phone portrait and
   landscape, at a path edge, a slope and a bush patch. Review bar: quiet, readable, no dashboard
   look. Taken with a new `scripts/shots-overlay.mjs` launched through `launchBrowser`.
4. `npm test` and typecheck green. No browser suite.

---

### Brief SU — Stand up without being pulled back, S

**Goal.** Walking off a seat never snaps you back, on your screen or on anyone else's.

**Scope in.**
1. **Reproduce first:**
   - `server/test/standUp.test.ts`: a seated player sends moves (a) before `stand`, (b) in the
     same tick, (c) after;
   - `client/test/standUpCorrection.test.ts` (pure handler): a seated correction older than the
     stand.

   **If neither reproduces a snap, stop:** record "not reproduced" in the backlog and change
   nothing.
2. **Fix whichever reproduces:**
   - **Server:** in `handleMove`, a move from a seated player more than 0.15 m from the seat
     performs the existing `interactions.stand` (seat freed once, exit through the resolver,
     including `bp:` seats), then validates the move from the exit with the normal budget. A later
     `stand` is a no-op.
   - **Client:** `LocalPlayer.tsx` ignores `correction(reason: 'seated')` with a `seq` below the
     seq at which it sent `stand`.

**Acceptance criteria.**
1. The reproducing tests fail before the fix and pass after.
2. The seat is freed exactly once. The final position is the exit plus the validated move. A
   forged far move from a seat is clamped by the distance budget. Built seats behave the same.
3. Unseated moves give byte-identical results to before, on a recorded fixture of 1,000 moves.
4. `npm test` and typecheck green.
5. Only if QA reproduces it in a browser: new `scripts/e2e-standup.mjs` (`STANDUP_PORT` 2679), one
   check. B on a phone sits, then walks off with the joystick; for 3 s A's snapshot never shows B
   back in the seat; zero console errors. Twice in a row.

---

### Brief D — Drag to build: wall runs and floor rectangles, M

**Goal.** A straight run of walls or fences, or a rectangle of floors or rugs, goes in with one
drag. Each piece is an ordinary server-validated placement.

**Scope in.**
1. `dragPlan.ts` (pure).
   - `planRun(start, end, kind, rot)`: wall, window wall, half wall, fence. Snapped to 1 m and the
     dominant axis.
   - `planRect(start, end, kind)`: floor, rug. At the piece's footprint spacing.
   - Requests carry kind / variant / x / z / rot / level only. Cells already holding an identical
     piece are skipped.
   - **At most 16 per drag.**
   - Roofs, mounts, table-top pieces, stairs-like and parametric pieces stay single.
2. `dragQueue.ts` (pure, fake-clock testable): sends one request per available token.
   - Before each send it re-validates with `validatePlacement` against the current index, so pieces
     already placed by the queue (foundations on slopes) are taken into account.
   - It follows the refusal policy in the findings: skip position refusals; on `rate_limited` wait
     `retryInMs` once; stop on account/world refusals; Esc, leaving build mode or disconnecting
     cancels.
   - The status line reads "placing 4 of 9…" and then "7 placed, 2 refused".
3. **Undo.** One drag is one undo step: removes its placed pieces top-down through the same queue.
4. **Mode toggle Single · Line · Area** in the dock and the landscape strip, on both platforms.
   - Single = exactly today.
   - In Line / Area: left-button / one-finger drag on the ground plans; the camera still pans with
     right/middle drag and two fingers.
   - Release (desktop) or Place (touch) commits.
   - Ghosts: the existing ghost mesh, instanced, red/green per cell with the refusal text on hover
     or tap.
5. Mount `<BuildOverlayToggle />` from O in the ··· menu (interface).

**Scope out.** Server or protocol changes, batch messages, diagonal runs, multi-storey drags.

**Acceptance criteria.**
1. `client/test/dragPlan.test.ts`:
   - runs along x and z at all four camera yaws;
   - a diagonal drag snaps to the dominant axis;
   - an existing identical wall is skipped;
   - the cap is 16;
   - a 3 x 3 floor rectangle gives 9 tiles at 2 m;
   - every planned request at a cell equals what the single ghost would request there.
2. `client/test/dragQueue.test.ts`:
   - it paces to an 8 / 2 per s bucket;
   - it skips `occupied` / `protected` / `nature`;
   - on `rate_limited` it waits once, then stops;
   - it stops on `cap` / `banned` / `disabled` with the reason;
   - cancel works;
   - Undo removes in top-down order;
   - on a slope fixture the second wall's request is re-validated against the first.
3. `npm test` and typecheck green.
4. `npm run e2e:drag` (new, `DRAG_PORT` 2677, desktop A + Pixel 7 touch B, `launchBrowser`; appended
   to `e2e-all.mjs`) passes twice in a row with **five checks**:
   1. A (Line) drags a 4 m wall run and (Area) a 2 x 2 floor rectangle. The server holds exactly
      those pieces; B sees them.
   2. B (touch, Line) drags a fence run of 5 on a slope. All five are on one level on both clients.
   3. A drags a 16-cell area with 3 blocked cells. 13 are placed, and the 3 show their reasons.
   4. In Single mode a desktop drag still pans the camera and a click still places one piece, as
      before.
   5. Undo removes A's last drag on both clients; zero console errors.

---

### Brief HD — Things by your home's door: letterbox and guest book, M

**Goal.** Each home gets a letterbox and a guest book just inside its doorway.
- The letterbox: only the owner opens it, to read their letters.
- The guest book: visitors sign it once a world-day, the owner may take entries down, anyone may
  report one, and players in a block relation with the owner cannot sign.
- Letters gain a player-card route and a reply button.

**Scope in.**
1. **Resolver chain** in `interactables.ts`.
   - `addInteractableResolver(fn) → unregister`.
   - `registerInteractableResolver(fn)` kept as a wrapper that sets a legacy slot, consulted first;
     its callers are unchanged.
   - Deterministic order.
2. `doorSpots(home, index)` appended to `shared/src/homes.ts`.
   - Two spots 0.7 m inside the doorway, left and right, shifted to a free side if a piece occupies
     one; otherwise just outside the door.
   - Always walkable, reachable through the doorway; render-only, no colliders.
3. `server/src/homes/door.ts`, registered from `homes/index.ts`.
   - **`hl:<profileId>` letterbox:** an interactable of a new non-`mailbox` kind. Owner-only; it
     reads through the letters service's existing list/read path and marks letters read everywhere.
   - **`hb:<profileId>` guest book.**
     - Entries go in `activity_notes` with `board_id 'home:<profileId>'`; fetched on open, pushed to
       open viewers; never in `state.activities`.
     - Rules: one signature per profile per book per world-day; ≤ 120 characters;
       `sanitizeMultiline` + `maskProfanity`; chat-mute pauses writing; rate limit `homeBook`;
       reportable.
     - Removal: the owner removes any entry, the author their own.
     - A block either way refuses with the neutral text "You can't sign this book."
   - **The signer must be inside** the owner-only home room (+0.3 m), in the doorway band, or in
     front of the door when the spot fell back outside. This is checked server-side in `door.ts`.
   - Home cleared → neither resolves. Re-homed on the same door → old entries return.
4. `WorldRoom.handleInteract`: route `hl:` / `hb:` to the homes door module after the existing
   checks.
5. **Letters.**
   - Player-card route: same room instance, within chat proximity, by server positions.
   - A reply button using the existing reply route.
   - The cycle 03 refusal and privacy rules unchanged.
6. **Client.**
   - `HomeDoor.tsx`: two instanced meshes, one draw call each, ≤ 250 triangles each; mounted in
     `GameCanvas.tsx`.
   - A letterbox mode in `LettersPanel.tsx`; the guest-book view exported from `Panels.tsx`.
   - "Write a letter" on `PlayerCard.tsx`.
   - `snapshot().homeDoor`.

**Scope out.** Home panel changes, a latch or doors, helpers, notifications beyond the existing
`lettersWaiting`.

**Acceptance criteria.**
1. `shared/test/resolverChain.test.ts`:
   - two resolvers both resolve;
   - unregister keeps the other;
   - the legacy slot is consulted first and replaced on re-register;
   - the order is deterministic.
2. `shared/test/homeDoor.test.ts`: `doorSpots` for doors on each side, with furniture on one or both
   sides; both spots are walkable and reachable through the doorway.
3. `server/test/homeDoor.test.ts`, letterbox:
   - owner-only: a forged `hl:` interact or read by another profile gets nothing, and a forged
     `mailRead` with it is refused;
   - letters read at home show as read at the Post House.
4. Same file, guest book:
   - signing works once per world-day;
   - removal: owner any, author own, others refused;
   - block either way → the neutral text; chat-muted refused;
   - a signer standing outside the wall within range is refused;
   - nothing appears in `state.activities`;
   - home cleared / re-homed behaves as stated.
5. Same file, player-card route: same instance and in range → ok; other instance or out of range →
   "This letter can't be delivered."
6. The existing built-seat tests (`shared/test/building2.test.ts`, `server/test/building*.test.ts`)
   and `server/test/letters.test.ts` pass unchanged. `npm test` and typecheck green.
7. `npm run e2e:homedoor` (new, `HOMEDOOR_PORT` 2678, desktop A + Pixel 7 touch B, `launchBrowser`;
   appended to `e2e-all.mjs`) passes twice in a row with **five checks**:
   1. A's home (staged through the real server path) shows a letterbox and a book on both clients.
   2. B writes to A from A's player card. A reads it at A's letterbox. B opening A's letterbox gets
      nothing.
   3. B signs A's book from inside. A sees it live and takes it down; it is gone on B.
   4. A blocks B, and B's next signing is refused with the neutral text.
   5. Zero console errors.

## Regressions QA must watch

| Brief | What could break | Where to look |
|---|---|---|
| G | Door/route sealing; walls crowding paths; clearable nature counts; Workshop sites; Post House / homes near paths | `e2e:combined` (door-seal sweep), `e2e:build`, `e2e:terrain` (slopes and tree clearing), `e2e:posthouse`, `shared/test/workshopProjects.test.ts` |
| O | Draw calls and frame time while building; phone strip layout; night readability | `e2e:phone`, `npm run perf:baseline` (one extra call only in build mode), screenshots |
| SU | Sitting and standing everywhere (town, indoor, built seats); movement corrections | `e2e:interiors` (indoor chair), `e2e:build2` (built chair), `e2e:acceptance` (bench), `e2e-player` (movement) |
| D | The single-piece flow; camera pan in build mode; touch building; undo; slopes | `e2e:build`, `e2e:build2`, `e2e:terrain`, `e2e:phone`, `e2e:roofs`, `e2e:drag` |
| HD | Every interact lookup (resolver chain): built seats, stations, doors; letters; homes | `e2e:build2` (built seat), `e2e:interiors`, `e2e:activities`, `e2e:posthouse`, `e2e:homes`, `e2e:homedoor` |

## Cycle 05 list — keep / reorder / drop

| Item | Ruling |
|---|---|
| Helpers stage 1 (migration #7) | **Add as #1**, with the binding cuts and the `host_profile_id` column above. |
| Stairs engine | **Reorder to cycle 06.** It would be the third editor of `validatePlacement` / `walkSurfaceAt` behind helpers and glaze unlocks. |
| Workshop stage 2: glaze unlocks | **Keep**, merged after helpers. It owns only the variant-lock check in `validatePlacement` (function-level, a separate early return) and the swatch in `BuildUi.tsx`. |
| Doors stage 1 (no latch) | **Reorder to after the stairs engine** (cycle 06/07), as already ruled. |
| Joined L roofs | **Keep.** It owns the roof functions in `building.ts` (`RoofParams`, outline helpers) and `meshes2.ts`; pairs well with drag-built houses. |
| Seed House + plots | **Keep**, with the Post House checks (footprint, terrain pad, door width) and G's margins. |
| Finer build culling | **Keep**, measured in the same scene; it now includes the overlay and drag ghosts. |
| Rain stage 1 | **Keep if the slate allows**, else cycle 06. |
| Chores | **Keep** the online count, the fire-ring spot and cleared trees on the map. **Add** the pickup/hidden "ring of walls" hole from Brief G (measure, then decide on a ring rule or larger margins for those two kinds). |

A full cycle 05 slate would be helpers, glaze unlocks, joined L roofs, the Seed House and finer
culling: five briefs, two of which edit different functions in `building.ts`.

## Needs the owner (unchanged)

- Real-device frame readings with the Settings meter.
- Whether to verify a real Postgres / Supabase instance.
