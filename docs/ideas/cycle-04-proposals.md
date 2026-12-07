# Cycle 04 — Ideas committee proposals (short update)

Date: 2026-11-28. This updates the cycle 03 roadmap; it is not a fresh survey. It was a read-only
pass on `7a4d13a` (nothing built, tested or launched). Sources: `cycle-03-proposals.md` (roadmap),
`cycle-03-decisions.md` ("Roadmap sanity check"), `backlog.md`, README (Letters, Building on slopes,
tree clearing, limitations), and the code named per proposal.

## What changed, and what the owner said

Cycle 03 built:
- the Post House (the room only) and letters stage 1;
- Workshop projects 4-6;
- shadow-caster culling (whole groups top out at about −12%; finer culling is now a backlog row);
- map label placement.

Two owner requests also landed: **tree removal** (120 of 175 trees, each costing 3 of the 20 daily
clears) and **building on slopes** (stone foundations up to 1.5 m, one level per house, door steps).
The suites are about 4-6× faster (`--jobs 2`), so one small browser suite per proposal is cheap.

The owner's pain: **"limited space makes it hard to grow, and building should feel easy."** The
committee looked at what is still awkward after the slope and tree rules, using the README rules as
they stand:
1. **You place one piece at a time.** A 4x4 room is 4 floor tiles and 8 walls: 12 aims, 12 Places.
   On a slope a walls-first house has a bare slope inside until every floor tile is laid
   (README: "Build floors inside a propped house — without them the inside is the bare slope").
2. **You can't see where you may build** until a red ghost tells you, one spot at a time.
3. **Margins eat land.** Every interactable has a flat 2.2 m no-build radius (a lamp and a bench are
   treated the same), paths have +0.7 m, and spawn points 3 m.
4. **Growing alone.** You cannot build with a friend (helpers are on the roadmap).

Proposals 1-3 answer this pain directly. Proposals 4-6 are the roadmap items the vetter confirmed
for this cycle.

## Roadmap rulings applied

- Letters stage 2 **merges with the home guest book** into one "things by your home's door"
  proposal (#5).
- **Stairs engine moves to cycle 05.**
- Helpers follow the amended D5 rule (the owner never builds on helper pieces) and take migration #7.
- The stand-up snap fix is server-side.
- Small roofs / hip caps run **only if a QA sweep names bad sizes**. No sweep result is recorded in
  `backlog.md`, so they are not in this slate.
- Workshop stage 2 (glaze unlocks) is to follow helpers. Since both write `building.ts`, it moves to
  cycle 05.

## Cycle 04 slate (recommended priority order)

| # | Name | Type | Size | Server change? | Browser |
|---|---|---|---|---|---|
| 1 | Drag to build: wall runs and floor rectangles | update | M | none | new `e2e-drag.mjs` (4 checks) |
| 2 | Show where I can build | update | S | none | none (unit + screenshots) |
| 3 | More room to build: margins that fit the thing | update | S-M | shared rule only | none (unit + measurement) |
| 4 | Help build my home, stage 1 (helpers) | new feature | M | yes, migration #7 | new `e2e-helpers.mjs` (5 checks) |
| 5 | Things by your home's door: letterbox + guest book | new feature | M | yes, no migration | new `e2e-homedoor.mjs` (5 checks) |
| 6 | Stand up without being pulled back | maintenance | S | yes (move handler) | 1 check added to a new tiny suite, or none if not reproduced |

### File-by-proposal map

"W" = writes. "A" = append-only (new entries at the end; no edits to existing lines). "S" = writes
one named function or section only. Reads are free.

| File / area | 1 Drag | 2 Overlay | 3 Margins | 4 Helpers | 5 Home door | 6 Stand-up |
|---|---|---|---|---|---|---|
| `client/src/build/actions.ts`, `input.ts` | W | | | | | |
| `client/src/build/BuildUi.tsx`, `store.ts`, `build.css` | W | A: one toggle in ··· / dock | | A: "added by" line + Remove on helper pieces (selection card) | | |
| new `client/src/build/dragPlan.ts` | W | | | | | |
| new `client/src/build/BuildableOverlay.tsx` + one mount line in `client/src/game/GameCanvas.tsx` | | W | | | | |
| `shared/src/building.ts` | | | S: `PROTECTED_MARGINS`, `buildableAt` | S: `supportsOf`, remove/cascade rules, ctx field | | |
| new `shared/src/helpers.ts` | | | | W | | |
| `server/src/building/index.ts` | | | | W: place/remove checks | A: resolver registration via chain | |
| `shared/src/world/interactables.ts` (resolver → chain) | | | | | W | |
| `client/src/build/sync.ts` (resolver line) | | | | | W | |
| `server/src/homes/index.ts` | | | | A: register `helpers.ts` | A: register `door.ts` | |
| new `server/src/homes/helpers.ts`, `client/src/ui/panels/HomeHelpers.tsx` | | | | W | | |
| new `server/src/homes/door.ts`, `client/src/build/HomeDoor.tsx` | | | | | W | |
| `server/src/letters/**` | | | | | W: home-letterbox route | |
| `server/src/rooms/WorldRoom.ts` | | | | | S: `handleInteract` (route `hb:`/`hl:`) | S: `handleMove` |
| `client/src/ui/panels/SimplePanels.tsx` (`HomePanel`) | | | | A: helpers section | A: guest-book line | |
| `client/src/activities/Panels.tsx` (export guest-book view) | | | | | W (one word) | |
| `server/src/persistence/migrations.ts` | | | | #7 | | |
| `shared/src/protocol.ts`, `shared/src/config.ts` | | | | A | A | |
| new test files (named per proposal) | W | W | W | W | W | W |

**Parallel:**
- **#1, #2, #3 and #6 share no written file and can be built at the same time.** #2's one toggle in
  `BuildUi.tsx` is append-only; #1 owns that file.
- **#4 and #5 can be built alongside them** and alongside each other. They meet only in append-only
  spots (homes `index.ts` registration, `HomePanel` sections, `protocol.ts`, `config.ts`) and in
  `WorldRoom.ts`, where #5 writes `handleInteract` and #6 writes `handleMove`.
- **#3 and #4 both write `shared/src/building.ts`, but different functions.** #3 is a one-file
  constant/predicate change; merge it first.

**Merge order:** 3 → 2 → 6 → 1 → 5 → 4. Helpers goes last: it changes the support rulebook, so its
regression run covers everything.

**Common rules:**
- Real multiplayer only; server-authoritative.
- Player text: sanitize + filter + caps; refused while chat-muted; rate-limited; reportable.
- Procedural assets; desktop and phone.
- Zero console errors.
- "Twice in a row" means two consecutive green runs of the named suite.
- New suites go in `e2e-all.mjs` (one line each) with their own default port.
- No AI or model names.

---

### 1. Drag to build: wall runs and floor rectangles

**Type:** update · **Size:** M · **Client only**

**Player-visible result.**
- **Walls and fences:** in build mode, with a wall-type piece (wall, window wall, half wall, fence),
  press on the ground and drag. The ghost becomes a whole straight run, snapped to 1 m and to a
  quarter turn, green where it fits and red where it doesn't, with a count ("6 walls").
- **Floors and rugs:** with a floor (or rug), drag a rectangle and you get a ghost of every tile
  ("9 floor tiles").
- **Placing:** release (desktop), or tap Place (touch), and the pieces go in one after another. Each
  is a normal placement the server validates, and refused ones stay red with their reason. Undo
  takes back the whole drag.
- **Single pieces:** a short press without dragging still places one piece exactly as today.
- **Slopes:** a walls-first propped house gets its floor in one drag, which removes the bare-slope
  inside the README warns about.

**Why now.** It is the owner's "building should feel easy". A 4x4 room drops from 12 aim-and-place
actions to 2 drags. It needs no server or protocol change: each tile is one ordinary `C2S.build`
placement, paced by the existing per-profile bucket (8 burst, 2/s). The status line shows
"placing 4 of 9…".

**Files / areas.**
- New `client/src/build/dragPlan.ts` (pure): `planRun(start, end, kind)` and
  `planRect(start, end, kind)`. Each returns placement requests, using the shared `snapToGrid`,
  `autoLevel` and `validatePlacement` (the same calls the single ghost uses), capped at **16 pieces
  per drag** so one drag can't flood the bucket.
- `client/src/build/actions.ts`:
  - a queue that sends one request per available token;
  - it stops on the first refusal that isn't a position refusal (caps, ban, rate) and shows the
    reason;
  - Undo removes the drag's pieces top-down.
- `client/src/build/input.ts`: pointer down / move / up with a 6 px drag threshold. Touch uses
  press-drag on the ground. One finger already pans the camera in build mode, so on touch
  **drag mode is a toggle** in the dock (Single · Line · Area).
- `client/src/build/BuildUi.tsx` + `store.ts`: the Single / Line / Area toggle (also in the
  landscape strip's ··· menu) and the count in the status line. Roofs, mounts and table-top pieces
  stay single.

**Risks.**
- **Touch gesture conflicts** with camera pan and twist. Answered by the explicit toggle on touch.
- **A long queue racing other actions.** Leaving build mode or pressing Esc cancels the remainder.
- **Ghost cost** for 16 ghosts: reuse the instanced ghost mesh, measured with
  `snapshot().buildRender`.

**Acceptance criteria.**
1. `client/test/dragPlan.test.ts`:
   - a run along x and along z at all four camera yaws;
   - a diagonal drag snaps to the dominant axis;
   - a run over an existing wall skips it;
   - the cap is 16;
   - a rectangle of 3x3 floors gives 9 tiles at 2 m spacing;
   - on a slope every planned piece of one house gets the same level (`autoLevel`);
   - every planned request equals what the single ghost would send at that cell.
2. `client/test/dragQueue.test.ts`:
   - the queue paces to the bucket (fake clock);
   - it stops with the reason on `cap` / `banned` / `rate_limited`;
   - it continues past `occupied` / `protected`;
   - Esc cancels;
   - Undo removes the drag's pieces in top-down order.
3. `npm test` and typecheck are green. `e2e:build`, `e2e:build2` and `e2e:terrain` pass unchanged
   once on the final tree (single-piece flow intact).
4. `npm run e2e:drag` (new, `DRAG_PORT` 2691, desktop A + Pixel 7 touch B), twice in a row, **four
   checks**:
   1. A drags a 4 m wall run and a 2x2 floor rectangle; the server has exactly those pieces and B
      sees them.
   2. B (touch, Line mode) drags a fence run of 5 on a slope; all five are on one level on both
      clients.
   3. A drags a 16-tile area where 3 cells are blocked; 13 are placed, and the 3 refusals show
      their reason.
   4. Undo removes A's last drag on both clients, and there are zero console errors.

---

### 2. Show where I can build

**Type:** update · **Size:** S · **Client only**

**Player-visible result.** While building, the ground around you within your build range (9 m) is
softly tinted:
- warm green where you can build;
- muted red where the land is protected (paths, the square, near benches and doors);
- a light hatch where you could build after clearing a bush, rock or tree.

It fades with distance and disappears when you leave build mode. A **Show buildable land** toggle
(on by default) sits in the dock's ··· menu.

**Why now.** It answers "hard to grow": finding a free, buildable patch today is trial and error
with a red ghost. It also makes the slope rules visible: steeper-than-1.5 m ground shows as not
buildable.

**Files / areas.**
- New `client/src/build/BuildableOverlay.tsx`:
  - a ground-hugging decal grid (one `InstancedMesh` of 0.5 m quads, or one `DataTexture` projected
    on a terrain-following plane) covering the 18 m disc around the player;
  - rebuilt when the player moves more than 1 m, or on a piece placed or removed nearby;
  - classes from the shared predicates: `buildableAt` / `isBuildable`, foundation height ≤ 1.5 m,
    `natureBlocking` → "clear first";
  - per frame cost: none beyond one draw call.
- One mount line in `client/src/game/GameCanvas.tsx` (next to `BuildFoundations`).
- One toggle line in `BuildUi.tsx` (append-only).

**Risks.**
- **Readability over grass and stone.** Use the palette's muted greens and terracotta at low alpha,
  and check by screenshots day and night.
- **Rebuild cost on slow phones:** about 1,300 cells per rebuild. A unit-test bound is set; rebuild
  at most every 250 ms.

**Acceptance criteria.**
1. `client/test/buildableOverlay.test.ts`:
   - the class of each cell equals `buildableAt` (+ foundation limit, + nature) at sample points: a
     path, the square, near a bench, near a door apron, a bush, a cleared tree, a 1.9 m slope, open
     meadow;
   - a rebuild of the 18 m disc takes under 25 ms in Node.
2. One extra draw call while building and none outside build mode (`snapshot().frame.calls` read in
   the test via the render counters helper, or asserted in the component's debug section
   `snapshot().buildOverlay = {cells, calls}`).
3. Screenshots in `docs/screenshots/build/overlay-*`: desktop day and night, phone portrait and
   landscape, at a path edge, a slope and a bush patch. Review bar: quiet, readable, no dashboard
   look.
4. `npm test` and typecheck are green. `e2e:phone` passes once (the strip still has its controls).

---

### 3. More room to build: margins that fit the thing

**Type:** update · **Size:** S-M · **Shared rule change, no server code**

**Player-visible result.** You can build closer to small things: a lamp post, a trail sign, a flower
planter, a mailbox. You can also build a little closer to paths. Benches, seats, doors, spawn points
and landmarks keep their room. Measured across the island, the share of buildable ground goes up.
The exact number is measured and published; the committee expects about +8-12% of today's buildable
area near the town edge, where space is tightest.

**Why now.** It is the owner's "limited space". Today `PROTECTED_MARGINS.interactable` is a flat
2.2 m for all of the island's interactables (`shared/src/building.ts` l.694-698), whether it is a
lamp or a bench. Paths get +0.7 m.

**Files / areas.**
- `shared/src/building.ts`, `PROTECTED_MARGINS` and `buildableAt` only:
  - per-kind interactable margins:
    - seats, doors, stations, keepers: **2.2 m**, unchanged;
    - mailboxes, signs, notice boards, pickups and inspect points: **1.4 m**;
    - lamps and light switches: **1.0 m**;
  - path margin **0.7 → 0.5 m**;
  - spawn, landmarks, square, decks and water unchanged.
- The 4 m block-relation rule and the "solid piece over a player" rule are unchanged.
- No stored piece changes; relaxing a rule never invalidates existing pieces.

**Risks.**
- **Boxing in an interactable** (walls around a mailbox so nobody can use it). Answered by a
  reachability test: after the change, for every interactable, the worst case of walls placed at
  its new margin on all sides must leave its interaction spot reachable. The same method as the
  door-seal sweep in `e2e:combined` ("no door of any building can be sealed by legal pieces"), run
  in a unit test.
- **Paths visually crowded** at 0.5 m. Answered by screenshots at the Residential lanes.

**Acceptance criteria.**
1. `shared/test/margins.test.ts`:
   - per-kind margins are applied (a lamp at 1.1 m buildable, a bench at 2.1 m not);
   - a path at 0.55 m is buildable and at 0.45 m is not;
   - **no interactable can be sealed**: for each one, a ring of legal walls at its new margin
     still leaves its interaction anchor reachable from the nearest path (flood fill with the shared
     collision);
   - every piece in a fixture world built under the old rules is still valid.
2. A measurement in the same test file (logged, and asserted with a floor): the buildable share of a
   0.5 m sample grid over the island before and after. After ≥ before; the numbers go into README.
3. Before/after screenshots of three tight spots (Residential lanes, near the Post House, near the
   Café terrace) with the overlay from #2 if it has merged, else the ghost.
4. `npm test` and typecheck are green. `e2e:combined` (door/route sealing) and `e2e:build` pass once
   on the final tree.

---

### 4. Help build my home, stage 1 (helpers)

**Type:** new feature · **Size:** M · **Migration:** #7

**Player-visible result.**
- **Inviting:** in the Home panel, **Invite a helper** lists players near you in your room instance.
  The invitee gets "Ivy invited you to help build Fern Cottage" with Accept / Decline.
- **Building:** an accepted helper can build inside your home and on your walls: furniture, a second
  storey, an extension wall, a roof over a new wing.
- **Who removes what:** selecting a helper's piece shows "added by Wren". You can remove anything in
  your home, and anything resting on what you remove goes with it (Wren gets a notice). Wren can
  always remove Wren's own pieces. You can uninvite at any time; the pieces stay, still Wren's, and
  you can remove them.
- **Limits:** up to 4 helpers. Blocking either way ends it.

**Why now.** It is the owner's "hard to grow" with friends, the regular's top ask since cycle 01,
and the confirmed cycle 04 roadmap item on the amended D5 rule.

**Files / areas.**
- Migration #7: `home_helpers (world_id, owner_profile_id, helper_profile_id, invited_at,
  accepted_at NULL, PRIMARY KEY (world_id, owner_profile_id, helper_profile_id))`.
- New `shared/src/helpers.ts` (pure): `mayRestOn(piece, support, rel)` and `ownerMayRemove`.
- `shared/src/building.ts` (`supportsOf` / validation ctx / removal), with these rules:
  - a piece rests only on its own builder's pieces, or, for an accepted helper inside the home's
    owner-only room + 1 m, on the **owner's** pieces;
  - the **owner never rests on helper pieces**, and helpers never rest on other helpers' pieces;
  - the owner's removal inside the home cascades helper dependents;
  - helper pieces count against the helper's cap.
- `server/src/building/index.ts` place/remove checks; new `server/src/homes/helpers.ts` (invite,
  accept, decline, uninvite, 24 h invite expiry, cap 4, auto-uninvite on block either way);
  protocol and config appends.
- Client: `client/src/ui/panels/HomeHelpers.tsx` (the Home panel section plus the invite toast) and
  the selection card's "added by" line plus owner Remove (append to `BuildUi.tsx`).
- The home's room comes from homes' owner-only `houseFor`, never from any-owner `enclosureAt`.

**Risks.**
- **This touches the support rulebook every placement uses.** Answered by:
  - all existing building tests unchanged and green;
  - a property test for **both** directions (the owner can always remove everything they own, and
    every helper can always remove everything they own, top-down);
  - no behaviour change when no helper relation exists.
- **Griefing by invited helpers** (ugly additions). The owner can remove anything in the home, and
  can uninvite.

**Acceptance criteria.**
1. `shared/test/helpers.test.ts`:
   - a helper's wall on the owner's wall inside the home → ok;
   - the same placement 2 m outside the room → refused;
   - a non-helper → refused;
   - the owner placing on a helper's piece → refused (`unsupported`, with the reason text);
   - a helper placing on another helper's piece → refused;
   - the owner removes a supporting wall → the helper's dependents cascade;
   - a helper removing an owner piece → refused;
   - a property test of 500 random sequences, after which each player can remove all their own
     pieces.
2. The existing `shared/test/building*.test.ts`, `roofs.test.ts` and `server/test/building*.test.ts`
   pass unchanged.
3. `server/test/helpers.test.ts`:
   - invite / accept / decline / expire;
   - cap 4;
   - a block either way uninvites;
   - forged placement as a non-helper → refused;
   - after uninvite, helper pieces stay, the owner can remove them, and the helper can still remove
     them;
   - helper pieces count against the helper's cap;
   - migration #7 applies on a fresh DB and on one at #6, and the migration-list assertions (read
     from the module since cycle 02) pass.
4. `npm run e2e:helpers` (new, `HELPERS_PORT` 2692, desktop A owner + Pixel 7 touch B), twice in a
   row, **five checks**:
   1. A invites B from the Home panel; B accepts by touch.
   2. B places a chair and a second-storey wall on A's wall; A sees both, with "added by B".
   3. A removes the wall under B's; both disappear on both clients and B gets the notice.
   4. A uninvites B; B's next placement there is refused with a visible reason.
   5. Restart: the relation is gone, B's chair stays, A removes it; zero console errors.

---

### 5. Things by your home's door: letterbox and guest book

**Type:** new feature · **Size:** M · **No migration**

**Player-visible result.** Every home gets two small things just inside its doorway:
- **A letterbox.** Only the owner can open it, to read their letters; they arrive there as well as
  at the Post House pigeonholes.
- **A guest book.** Visitors sign it once a world-day (120 characters). The owner can take down any
  entry; anyone can report one; players blocked by (or blocking) the owner can't sign.

From a player's card you can now **Write a letter** to someone standing near you in the same room
instance, and you can reply from a letter. Both use the stage 1 rules: one neutral refusal, no
read, delivery or online signals.

**Why now.** The vetter merged letters stage 2 with the deferred guest book. Both need the same
"thing at the home's door" render and interact path, and the resolver chain.

**Files / areas.**
- `shared/src/world/interactables.ts`: the resolver becomes a **chain**
  (`addInteractableResolver(fn) → unregister`). The old `registerInteractableResolver` stays as a
  wrapper. Building's registrations (server `building/index.ts`, client `build/sync.ts`) move to
  the chain, one line each.
- `shared/src/homes.ts` (append): `doorSpots(home)`. It returns two inside-the-doorway positions
  (left and right of the door, 0.7 m in), shifted if a piece occupies one, and always walkable and
  reachable from outside.
- New `server/src/homes/door.ts`:
  - the `hl:<profileId>` letterbox, owner-only reads through `server/src/letters` (a new
    read-at-home route);
  - the `hb:<profileId>` guest book (entries in `activity_notes`, `board_id 'home:<id>'`, fetched on
    open and pushed to open viewers, **never** in `state.activities`);
  - owner removal, block checks on sign, chat-mute, `sanitizeMultiline` + `maskProfanity`, rate
    limit `homeBook`;
  - neither is kind `mailbox`.
- `server/src/rooms/WorldRoom.ts` `handleInteract`: route `hl:` / `hb:` after the usual existence,
  range and `sameSpace` checks.
- `server/src/letters/`: the player-card route (co-presence in the same room instance, within chat
  proximity, by server positions) and the reply route (already a route since stage 1, now with a
  button).
- Client:
  - new `client/src/build/HomeDoor.tsx`: two instanced meshes, one draw call each, ≤ 250 triangles
    each, render-only, no colliders;
  - letterbox and guest-book panels (the letters panel reused; the guest-book view exported from
    `Panels.tsx`);
  - PlayerCard action (append);
  - Home panel line (append).

**Risks.**
- **The resolver chain touches every interact lookup.** Covered by the built-seat tests unchanged.
- **Letter leakage through the letterbox.** Owner-only on the server, with forged-reader tests.
- **A crowded doorway.** `doorSpots` falls back to just outside the door.

**Acceptance criteria.**
1. `shared/test/resolverChain.test.ts`: two resolvers, unregister, deterministic order, and the old
   API still works.
2. `shared/test/homeDoor.test.ts`: `doorSpots` for a door on each side, with furniture on one or
   both sides; both spots are walkable and reachable through the doorway.
3. `server/test/homeDoor.test.ts`:
   - the letterbox is owner-only (a forged `hl:` read by another profile gets nothing; a forged
     `mailRead` with it is refused);
   - letters read at home are marked read at the Post House too;
   - guest book: sign once per world-day, owner removes any entry, author removes their own, anyone
     else refused, blocked either way refused, chat-muted refused;
   - nothing appears in `state.activities`;
   - home cleared → neither resolves; re-homed on the same door → entries return;
   - player-card route: in range and same instance ok, other instance or out of range refused with
     the neutral text.
4. The existing built-seat tests pass unchanged; `npm test` and typecheck are green.
5. `npm run e2e:homedoor` (new, `HOMEDOOR_PORT` 2693, desktop A + Pixel 7 touch B), twice in a row,
   **five checks**:
   1. A's home (staged through the real server path) shows letterbox and book on both clients.
   2. B writes to A from A's player card; A reads it at A's letterbox. B's attempt to open A's
      letterbox gets nothing.
   3. B signs A's book; A sees it live and takes it down; it is gone on B.
   4. A blocks B; B's next signing is refused with the reason.
   5. Zero console errors.

---

### 6. Stand up without being pulled back

**Type:** maintenance · **Size:** S · **Server-side**

**Player-visible result.** When you stand up from a seat by walking or using the joystick, you walk
off straight away. There is no snap back into the chair, and nobody else sees you flicker back into
the seat.

**Why now.** It is cycle 04 slot 1 in the confirmed roadmap. The likely cause is in
`server/src/rooms/WorldRoom.ts` `handleMove`: moves from a player whose synced `seat` is still set
are answered with `correction(seated)` (l.~401). Moves sent in the gap before the server applies
`stand` pull the character back.

**Files / areas.** `server/src/rooms/WorldRoom.ts` `handleMove` only:
- if a seated player's move is more than a small threshold (0.15 m) from the seat, the server first
  stands them up through the existing `interactions.stand` path (which frees the seat and places
  them at the seat's exit);
- it then validates the move from the exit as usual;
- an explicit `stand` arriving afterwards is a no-op.

No client change: the client keeps predicting from the exit as it does today.

**Risks.**
- **Changing the move handler every player uses.** It is limited to the seated branch, and a test
  shows unseated moves give identical results.
- **Built seats** (resolved `bp:` seats) must use the same exit lookup.

**Acceptance criteria.**
1. **Reproduce first** in `server/test/standUp.test.ts`: a seated player sends `stand` and then two
   moves before it applies, in the reordered and the same-tick cases. Before the fix this shows a
   `correction(seated)`. **If the snap cannot be reproduced, stop**, record it in the PR and in the
   backlog as "not reproduced", and change nothing.
2. After the fix:
   - no `correction(seated)` for a move beyond the threshold;
   - the seat is freed exactly once;
   - the final position equals the exit plus the validated move;
   - a forged far move from a seat is still clamped by the distance budget;
   - built seats behave the same;
   - unseated moves are byte-identical before and after (a recorded fixture of 1,000 moves).
3. `npm test` and typecheck are green. `e2e:interiors` (seated checks) and `e2e:build2` (sitting on a
   built chair) pass once on the final tree.
4. Optional, only if reproduced in a browser by QA: one check in a new `e2e-standup.mjs`
   (`STANDUP_PORT` 2694): B on a phone sits, then walks off with the joystick; A never sees B back
   in the seat after B has left it (sampled from A's snapshot every frame for 3 s).

---

## Backlog rows weighed and not in this slate

| Row | Ruling |
|---|---|
| Fire ring hidden behind the Boathouse | A good chore (S, `Outdoor.tsx` placement or a small collider); give it to whoever merges #2 or #3 if time allows, or cycle 05 chores. |
| Finer build culling (per-instance / smaller cells for large groups) | Cycle 05 (performance slot), after #1's ghosts and #2's overlay add their draw calls, so it measures the real scene. |
| Small roofs and hip caps | Not run: no QA sweep result names bad sizes. Stays conditional. |
| Cleared trees on the map / baked shade under a cleared tree | Cycle 05 chore if QA defers it: the map panel and baked ground shading should read the cleared set (client only). |
| Letters "two-session notice" | Folded into #5's checks if it is about the arrival notice reaching only one of a player's two open sessions; otherwise a QA ticket. The row is not yet in `backlog.md`, so the exact behaviour could not be confirmed. |
| Faster headless renderer / remaining suite sleeps | Test speed is owned by the test-speed work; not proposed. |
| Workshop stage 2 (glaze unlocks) | Cycle 05, after helpers (both write `building.ts`). |

## Cycle 05 (refreshed, one paragraph each, in priority order)

1. **Stairs, stage 1: the level-aware movement engine (update, M), behind `BUILD_UPSTAIRS`, off by
   default.**
   - **Movement:** shared collision takes an optional level, and the player state gains an appended
     `level`.
   - **Walking surface:** `walkSurfaceAt` reaches upper floors that are reached by a stairs
     footprint. The stairs piece exists in the rulebook only.
   - **Server:** `handleMove` accepts level changes only across stairs.
   - **Unchanged:** the level-0 path is byte-identical, proven by a property test of random moves
     before and after.
   - **Tests:** forged level jumps refused; Unstuck from level 1.
   - **Browser:** none (no UI).
   - It now comes after helpers, so the two `building.ts` changes don't collide.
2. **Workshop stage 2: glaze unlocks (new feature, M).**
   - **Unlocks:** project 7 unlocks two glazed roof colours and two painted wall colours as variants
     of existing pieces. There is no new mesh.
   - **Palette:** locked swatches are greyed with "Made at the Workshop".
   - **Server:** `validatePlacement` refuses locked variants with reason `locked`.
   - **Anti-farming:** only profiles older than `WORKSHOP_MIN_PROFILE_AGE_MINUTES` count towards
     the distinct-player threshold (default 30; 0 in the existing activity suites' env).
   - **Browser:** two added checks in `e2e:activities`.
3. **Doors that close, stage 1, no latch (update, M), to the binding D6 constraints, after the
   stairs engine.**
   - **The door:** a door leaf for built doorways, opened and closed by E or a tap.
   - **Exit:** exit never depends on an interaction or timing. It is a one-way rule evaluated
     against the owner-only home room recorded by homes (never `enclosureAt`). It reuses the
     stairs engine's flag and level-0 equivalence pattern for any `resolveMovement` change.
   - **Tests:** a property test that everyone inside a home can always get out; Unstuck; town
     doors unaffected.
   - **Latch:** a later stage, after helpers have run a cycle.
4. **Joined L roofs (update, M).**
   - **Shape:** one roof over an L outline with one valley pair. Anything else falls back to two
     roofs.
   - **Data:** `RoofParams` gains an optional outline; old roofs are untouched and need no
     migration.
   - **Acceptance:** geometry tests (watertight, corner heights, triangles ≤ two separate roofs),
     screenshots of the L house before and after, and one added roof-tool check.
   - It pairs naturally with #1 (drag-built L houses are now quick to make).
5. **House 4 opens as the Seed House, with garden plots stage 1 (new feature, M).**
   - **The house:** the same footprint, terrain pad and door-width checks as the Post House, and a
     seed counter.
   - **Plots:** a row of shared plots behind it. Anyone can plant a seed packet from their
     collection, and anyone can water once per world-day. Growth is in real days and needs waterings
     by at least 2 different players.
   - **No ownership:** there are no owned plots, so nobody can squat on them.
   - **Records:** a Gazette line when something blooms.
   - **Tests:** server tests for the rules, and one small browser suite.
6. **Finer build culling (performance, S-M).**
   - **The change:** split large instanced groups by a smaller cell, or cull per instance for the
     biggest kinds (roofs, walls), measured against draw calls with `perf:baseline` in the same
     scene as cycle 03.
   - **Target:** recover at least half of the remaining shadow-pass excess.
7. **Rain, stage 1 (update, S-M).**
   - **Weather:** the same in every room instance, derived from the world clock.
   - **Look:** light rain on medium and high quality, overcast light on low.
   - **Acceptance:** two clients agree, perf baseline numbers before and after, screenshots by day
     and night.
   - It may slip to cycle 06 if the slate is full.

**Chores:**
- world-wide online count across instances;
- the fire-ring spot;
- the map and baked shade for cleared trees.

## Needs the owner (unchanged)

- Real-device frame readings with the Settings meter.
- Whether to verify a real Postgres / Supabase instance.
