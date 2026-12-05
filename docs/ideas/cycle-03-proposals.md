# Cycle 03 — Ideas committee proposals (+ provisional roadmap for cycles 04 and 05)

Date: 2026-11-28. Read-only pass on commit `7ea9bbf` (cycle 2 verified: homes with migration #6,
frame meter + 48 m chunked build instancing, hip roof tile courses). Nothing was built, tested or
launched. Sources: `docs/ideas/backlog.md`, `cycle-02-decisions.md` (deferred list, amended D2/D3/D5/D6,
"For the committee next cycle"), README (Homes, frame meter, known limitations), and the code named
in each proposal.

**The owner wants faster cycles.** So every proposal below is S or M (a few hours for one builder).
L items are split, and only stage 1 is proposed. Logic is carried by unit and server tests; each
proposal has **one small new browser suite or none**. A separate worker is making the browser test
suites faster right now, so **no proposal edits an existing `scripts/e2e-*.mjs`, `scripts/lib/*`
or `scripts/e2e-all.mjs` body**. New suites are new files, and registering them in `e2e-all.mjs`
(one line each) happens when the test-speed work has merged. This file contains the cycle 03 slate
and an ordered roadmap for cycles 04 and 05, so the next two committee passes can be short updates.

## Two open questions from the vetter, decided

- **Which public house opens after the Post House? → House 4, as the Seed House** (garden plots),
  in cycle 05. It is a "together" activity, it makes the island visibly alive over real days, and
  the store's seed packet curiosity already exists. The reading room stays a candidate for House 5.
- **Who may you write a letter to? → only people who have opened a way in:**
  1. the owner of a **pinned** home (pins are opt-in, D3);
  2. anyone who has **written to you** (reply);
  3. a player **in the Post House with you right now** (server positions).

  The recipient's "Receive letters" switch (D2a) overrides all three, and blocks are checked on
  send (new code). There is no global name search and no "people you've met" table. The client
  list is a convenience only; the server re-checks every route. Writing from someone's player card
  comes in stage 2 (cycle 04).

## Cycle 03 slate (recommended priority order)

| # | Name | Type | Size | Needs merged first |
|---|---|---|---|---|
| 1 | The Post House opens (House 3) | update (world) | M | — |
| 2 | Letters, stage 1: write at the desk, collect at the pigeonholes | new feature | M | #1 for its browser check only |
| 3 | Your home's guest book | new feature | M | — |
| 4 | The Workshop never runs dry, stage 1 (outdoor projects) | update | S-M | — |
| 5 | Shadow casters culled to the view (build layer) | performance | S-M | — |
| 6 | Map labels that don't collide | update | S | — |

Mix: 2 new features, 3 updates, 1 performance. One migration at most (letters reuse `mail_notes`;
guest book reuses `activity_notes`), so **migration #7 stays reserved for helpers** (cycle 04).

### File-by-proposal map

"W" = writes. "A" = append-only (new entries at the end of a list or file section; no edits to
existing lines). Reads are free. Rows with a single writer are conflict-free.

| File / area | 1 Post House | 2 Letters | 3 Guest book | 4 Workshop | 5 Shadow cull | 6 Map labels |
|---|---|---|---|---|---|---|
| `shared/src/world/buildings.ts` (house_3) | W | | | | | |
| `shared/src/world/interiors.ts` (SPECS + a `post` spec) | W | | | | | |
| `client/src/world/arch/walkin.ts`, `furniture.ts`, `arch/buildings.ts` | W | | | | | |
| `shared/src/activities.ts` | A: `STATIONS` (2 entries) | | | W: `PROJECTS`, `keeperLine` tinkerer case | | |
| `shared/src/world/interactables.ts` (resolver → chain) | | | W | | | |
| `server/src/building/index.ts`, `client/src/build/sync.ts` (one resolver line each) | | | W | | | |
| `server/src/rooms/WorldRoom.ts` (route `hb:` interacts) | | | W | | | |
| `server/src/homes/**`, `client/src/build/homes.ts` | | | W | | | |
| new `client/src/build/HomeBook.tsx` (+ mount line in `client/src/build/index.ts`) | | | W | | | |
| new `server/src/letters/**` | | W | | | | |
| `server/src/activities/index.ts` (station branch → letters) | | W | | | | |
| `server/src/services.ts` | | W | | | | |
| `client/src/activities/Panels.tsx` (2 station cases; export the guest-book view) | | W | | | | |
| new `client/src/ui/panels/LettersPanel.tsx`; `SimplePanels.tsx` (`HomePanel`) | | W | | | | |
| `shared/src/protocol.ts` | | A | A | | | |
| `shared/src/config.ts` (`rateLimits`) | | A: `letter` | A: `homeBook` | | | |
| `client/src/activities/Outdoor.tsx` | | | | W | | |
| `client/src/build/BuildLayer.tsx`, `docs/perf/baseline.json` | | | | | W | |
| `client/src/ui/panels/MapPanel.tsx`, new `client/src/ui/lib/mapLabels.ts` | | | | | | W |
| new test files (named per proposal) | W | W | W | W | W | W |
| new browser suite (one each, new file) | `e2e-posthouse.mjs` (with #2) | ← shared with #1 | `e2e-homebook.mjs` | none (server tests + screenshots) | none (`perf:baseline`) | none (unit + screenshots) |
| README / ARCHITECTURE | own paragraphs | own paragraphs | own paragraphs | own rows | perf section | Homes map sentence |

**Parallel:**
- **#1, #3, #4, #5 and #6 share no written file** (#1 and #4 both touch `shared/src/activities.ts`,
  but different arrays: #1 append-only to `STATIONS`, #4 only `PROJECTS` and the tinkerer line). All
  five can be built at the same time.
- **#2** can also be built alongside them. Its unit and server tests don't need #1, but its browser
  suite walks into the Post House, so it **merges after #1**.
- **#3 imports the guest-book view from `Panels.tsx`.** #2 owns that file and makes the view an
  `export` in its first commit. If #3 gets there first, #3 copies the view into `HomeBook.tsx`
  instead of editing `Panels.tsx`.
- **`protocol.ts` and `config.ts` are append-only** for #2 and #3; the second to merge rebases.

**Merge order:** 6 → 5 → 4 → 1 → 2 → 3. Small and isolated first; the Post House before Letters;
the resolver chain last so its regression run covers everything.

**Common rules:**
- Real multiplayer only; server-authoritative.
- Player text: sanitize + filter + length caps; refused while chat-muted; rate-limited; reportable.
- Procedural assets; desktop and phone.
- Zero console errors.
- "Twice in a row" means two consecutive green runs of the named suite.
- No AI or model names anywhere.

---

### 1. The Post House opens (House 3)

**Type:** update (world) · **Size:** M

**Player-visible result.** House 3 in the Residential District stops being "a future home" and
opens as **the Post House**. It is a small walk-in room with a writing desk under the window, a
counter, and a wall of wooden pigeonholes. It gets a hanging "Post House" sign and lamplight at
night. You walk in through the door like any other building; the cutaway, footsteps and indoor
audio work as in Houses 1-2. The desk and the pigeonholes are interaction spots ("Write a letter",
"Your pigeonhole"). Until proposal 2 merges, they answer "The post isn't sorted yet — soon." The
text is honest and there is no fake mail.

**Why now.** D1 (confirmed): Houses 3-5 open as public houses, one per cycle, and House 3 is the
Post House. It is the physical half of letters, split out so it can be built and reviewed on its
own.

**Files / areas.**
- `shared/src/world/buildings.ts`:
  - `house_3` → `enterable: true`, `futureHome: false`, name "The Post House".
  - **Keep the 6 x 5.5 m footprint.** Do not use `home()`/`grown`; growing it would widen the
    protected zone over existing player pieces.
  - Door width 1.05 → about 1.3 if the interior needs it.
- `shared/src/world/interiors.ts`:
  - a `POST` spec (purpose: add `'post'` to `InteriorPurpose`);
  - anchors `entrance`, `desk`, `pigeonholes`, `counter`;
  - furniture: desk, chair, counter, pigeonhole wall, parcel shelf, plant, rug;
  - one seat (the desk chair), lights;
  - `SPECS.house_3 = POST`.
- `client/src/world/arch/furniture.ts`: two new procedural furniture kinds (`pigeonholes`,
  `post_counter`) in the existing clay/painted-wood style, with a triangle budget (≤ 2,500 together).
- `client/src/world/arch/buildings.ts`: drop the future-home dressing for house_3 (the `futureHome`
  branch, l.406) and add the hanging sign.
- `shared/src/activities.ts`: **append** two `STATIONS` (`station_post_desk`,
  `station_post_pigeonholes`), each on its anchor. `OPENING_HOURS` gets no entry, so it is always
  open (letters are not a keeper's job).
- Until #2 merges, the server answers these two stations with a fixed "not sorted yet" result. That
  is one branch in the activities station switch, which #2 replaces.
- `worldDataHash` changes (expected). `server-integration.mjs` computes its fingerprint from shared
  data, so check that it still runs; do not edit the script.

**Risks.**
- **Existing player pieces near House 3:** the footprint is unchanged, so the protected zone is
  unchanged. Criterion 3 proves it.
- **The two "future homes" left** (4, 5) must keep their look.
- **Reachability** of the new anchors and seat through a 6 m wide door side.

**Acceptance criteria.**
1. `shared/test/postHouse.test.ts`:
   - every anchor and the seat are reachable from each spawn point through the door (same method
     as `shared/test/interiors.test.ts`);
   - the seat exit is walkable;
   - walls block;
   - `spaceAt` inside is `house_3`;
   - `sameSpace` desk/outside is false.
2. The same file: Houses 4 and 5 are still `futureHome: true` and closed, and every other
   building's data (position, size, door) is identical (compared against a frozen copy of the
   values in the test).
3. `PROTECTED_ZONES` for `house_3`: the footprint zone is unchanged; any change to the door apron is
   listed in the test, with a comment explaining it.
4. `npm test` and typecheck are green, and the existing `shared/test/interiors.test.ts` and
   `world-reach.test.ts` pass unchanged.
5. Screenshots in `docs/screenshots/posthouse/`:
   - exterior by day and night;
   - interior by day and night on desktop and phone portrait;
   - the cutaway at two rotations.

   Review bar: it reads as a sibling of Houses 1-2; the pigeonholes are readable; there is no "future
   home" dressing.
6. Browser: covered by #2's `e2e-posthouse.mjs` (walk in by tap-to-move, cutaway opens, stations
   prompt). If #2 slips, #1 ships with a two-check version of that suite: A walks in and B sees A
   inside, and there are zero console errors.

---

### 2. Letters, stage 1: write at the desk, collect at the pigeonholes

**Type:** new feature · **Size:** M

**Player-visible result.** At the Post House desk you write a letter of up to 400 characters to:
- someone whose home is on the map;
- someone who has written to you;
- someone standing in the Post House with you.

The letter goes into their pigeonhole, and only they can open it. When you have post, the Home
panel says "2 letters waiting at the Post House". At your pigeonhole you read, delete or report
letters, and you can switch **Receive letters** off. Letters never appear in the Gazette or World
Memory.

**Why now.** It is first in line from cycle 02, with the D2 amendments: a private letterbox, blocks
checked on send, a receive switch, no `mailbox`-kind interactable, a server-validated recipient,
and no memory events. Stage 1 needs no home letterbox and no player-card route.

**Files / areas.**
- New `server/src/letters/`:
  - **Storage:** rows in `mail_notes` with `mailbox_id = 'letters:<profileId>'`. No migration.
    `mailRead` / `mailboxInRange` can never serve a `letters:` id, because no interactable has one
    and `mailboxInRange` requires kind `mailbox` (unit-tested).
  - **Read state** is in-memory plus a `world_sets` key `letters:read:<profileId>`; the
    receive-switch is a `world_kv` key `letters:off:<profileId>`. Both are existing tables.
  - **Rules:**
    - sender must be in range of `station_post_desk` and on the same side of the wall;
    - recipient exists and is not banned;
    - recipient reachable by one of the three routes above (pinned home from the `homes` table;
      reply = a letter from them exists; co-presence = their server position is inside the
      Post House);
    - recipient's receive switch is on;
    - `isBlockedBetween` is false;
    - sender is not chat-muted;
    - text goes through `sanitizeMultiline` + `maskProfanity`, capped at 400;
    - caps: **5 letters per sender per real day, 1 per sender→recipient per real day, inbox capped
      at 50** (oldest read dropped first; an inbox full of unread letters refuses new ones with
      "Their pigeonhole is full");
    - rate limit `letter`.
  - Reading requires range of `station_post_pigeonholes`. Delete is recipient-only. Report goes
    into the normal reports table with the letter as evidence.
- `server/src/activities/index.ts`: the two Post House stations delegate to the letters service
  (replaces #1's placeholder branch).
- `server/src/services.ts`: registration.
- `shared/src/protocol.ts` (append):
  - `C2S.letterSend {to, text}`, `C2S.letterList`, `C2S.letterDelete {id}`,
    `C2S.letterReport {id}`, `C2S.letterRecipients`, `C2S.lettersReceive {on}`;
  - `S2C.letters` (own inbox), `S2C.letterRecipients` (who you may write to now, server-computed),
    `S2C.lettersWaiting {count}` (on join and on arrival; count only).
- `shared/src/config.ts`: `rateLimits.letter`.
- `server/src/http/admin.ts`: `GET /api/admin/letters?profile=` (read-only, mirrors notes) for
  moderation.
- Client:
  - new `client/src/ui/panels/LettersPanel.tsx` (writing view and pigeonhole view, `Sheet` with
    `peek`, paper tone like the guest book);
  - `Panels.tsx`: two station cases, plus `export` of the guest-book view for #3;
  - `SimplePanels.tsx` `HomePanel`: "N letters waiting" + the **Receive letters** switch (the
    "Letters" planned card is replaced by the working line);
  - debug: `snapshot().letters = {waiting, inbox: ids}`.

**Risks.**
- **Harassment by post.** Answered by the route rule, the receive switch, blocks on send, the caps,
  reports and admin view. The co-presence route is the weakest; it needs both people in one small
  room, and the recipient can block.
- **Leaking letters through public mail paths.** Covered by explicit tests.

**Acceptance criteria.**
1. `server/test/letters.test.ts`:
   - writing a letter succeeds by each of the three routes;
   - refused with a distinct reason for each of:
     - no route;
     - receive switched off;
     - blocked in either direction;
     - recipient banned;
     - recipient does not exist;
     - sender chat-muted;
     - out of range or wrong side of the wall;
     - over the per-day cap;
     - over the per-recipient cap;
     - pigeonhole full;
   - only the recipient lists, reads and deletes;
   - report creates a report with the text as evidence;
   - HTML is stored and returned as text; profanity is masked;
   - no letter id or text ever appears in World Memory events or Gazette input (asserted on the
     memory service);
   - restart keeps letters, read state and the switch.
2. `server/test/letters.test.ts` (security): a forged `mailRead` / `mailSend` with
   `mailboxId: 'letters:<id>'` is refused, and `letterList` returns only the caller's inbox.
3. `npm test` and typecheck are green.
4. `npm run e2e:posthouse` (new, `POSTHOUSE_PORT` 2681, desktop A + Pixel 7 touch B, fresh data dir)
   passes twice in a row, with **five checks**:
   1. A walks into the Post House by tap-to-move; the cutaway opens; the desk prompt shows.
   2. B pins B's home (via the protocol helper used by `e2e-homes`). A writes to B from the desk,
      and B's Home panel shows "1 letter waiting".
   3. B walks to the pigeonholes and reads it. A third page C (a guest) gets nothing from forged
      `letterList` / `mailRead`.
   4. B blocks A, and A's next letter is refused with the visible reason.
   5. Zero console errors.
5. README "Homes" gains a Letters paragraph; the Testing table gains the new suite row.

---

### 3. Your home's guest book

**Type:** new feature · **Size:** M

**Player-visible result.** Every home gets a small guest book on a stand just inside its doorway.
Visitors walk up, press E (or tap it) and sign (120 characters, once per world-day per book). The
owner can take down any entry in their own book; anyone can report one. Players blocked by (or
blocking) the owner can't sign. The book is part of the house: when the home is cleared, the stand
goes away, and if the same house is made home again the old entries come back.

**Why now.** It is deferred from cycle 02 to "cycle 03 with letters". It makes a home a place
people visit and leave a mark, and that matters more now that pins exist.

**Files / areas.**
- `shared/src/world/interactables.ts`: `registerInteractableResolver` becomes a **chain**
  (`addInteractableResolver(fn) → unregister`). The old function stays as a thin wrapper so
  callers keep working. This is required, because building already holds the single slot
  (server `building/index.ts` l.240, client `build/sync.ts`).
- Shared pure helper in `shared/src/homes.ts`: `bookSpot(home)`. It returns the inside-doorway
  position and yaw from the home's door piece: 0.7 m inward, offset 0.6 m to the side, and moved
  to the other side if a piece occupies it. The book is always reachable and never blocks.
- `server/src/homes/`:
  - resolver for `hb:<profileId>` (kind `station`-like, not `mailbox`);
  - `sign`, `remove` (owner or author), `report`;
  - entries live in `activity_notes` with `board_id = 'home:<profileId>'` (existing table and
    repository, no migration);
  - **not** synced via `state.activities`: fetched on open (`C2S.homeBook {owner}` →
    `S2C.homeBook`) and pushed to sessions with that book open;
  - rules: one signature per profile per book per world-day, `sanitizeMultiline` + `maskProfanity`,
    120 chars, chat-mute pauses writing, block check on sign (new), rate limit `homeBook`.
- `server/src/rooms/WorldRoom.ts`: `handleInteract` routes `hb:` ids to homes after the usual
  existence, range and `sameSpace` checks, as it does for `bp:` today.
- Client:
  - new `client/src/build/HomeBook.tsx`: an instanced stand mesh (one draw call for all homes,
    ≤ 200 triangles), render-only and collider-free, plus the panel using the exported guest-book
    view;
  - `client/src/build/homes.ts` (resolver + data);
  - `snapshot().homeBooks`.

**Risks.**
- **The resolver chain touches every interact lookup** (seats included). It is covered by running
  the existing built-seat tests unchanged.
- **A book spot crowded by furniture.** Placement chooses a free side; if none is free, the book
  stands just outside the door and the server checks it is still reachable.
- **Name collision.** The House 1/2 books are `STATIONS` with their own board ids, unaffected.

**Acceptance criteria.**
1. `shared/test/homeBook.test.ts`:
   - `bookSpot` for a door on each of the four sides, with furniture on one side, and with both
     sides blocked;
   - the spot is always walkable (`isWalkable`) and reachable from outside through the doorway.
2. `shared/test/resolverChain.test.ts`: two resolvers both resolve; unregistering one keeps the
   other; the order is deterministic; the old `registerInteractableResolver` still works.
3. `server/test/homeBook.test.ts`:
   - sign once per world-day;
   - the owner removes any entry; the author removes their own; anyone else is refused;
   - blocked either way → refused with reason;
   - chat-muted → refused;
   - entries never appear in the room state's `activities` map;
   - home cleared → the interactable no longer resolves; re-homed on the same door → old entries
     return;
   - restart persists.
4. The existing `shared/test/building2.test.ts` and `server/test/building*.test.ts` (built seats)
   pass unchanged; `npm test` and typecheck are green.
5. `npm run e2e:homebook` (new, `HOMEBOOK_PORT` 2682, desktop A + Pixel 7 touch B) passes twice in
   a row, with **four checks**:
   1. A's home (staged through the real server path) shows the stand on both clients.
   2. B walks in by tap, signs, and A sees the entry live.
   3. A takes it down; it is gone on B. B blocks A; B's next signing is refused with the reason.
   4. Zero console errors.

---

### 4. The Workshop never runs dry, stage 1 (outdoor projects)

**Type:** update · **Size:** S-M

**Player-visible result.** After the lanterns, the weather vane and the bunting, Bram has three more
town projects. Each changes the island for good when the town finishes it:
1. **Window boxes for the Town Hall**: flower boxes under its front windows.
2. **A bench circle at the waterfront**: three benches round a small stone fire ring. They are
   decorative only, not seats, so the set of interactables stays unchanged.
3. **Lanterns along the Mossy Bridge.**

His line changes from "Every project on the list is done. More are coming." to the current
project. The final dead-end line stays only after all six are done.

**Why now.** The dead end is real (`activities.ts` l.477). Stage 1 is data plus art only: no unlocks
and no change to how contributions count, so `e2e:activities` behaviour is unchanged (stage 2, the
glaze unlocks with a profile-age rule, is in the cycle 04 roadmap).

**Files / areas.**
- `shared/src/activities.ts`: three `PROJECTS` entries (ids `hall_windowboxes`,
  `waterfront_circle`, `bridge_lanterns`, with stage names).
- `client/src/activities/Outdoor.tsx`: three outcome groups in the town kit's style, lit at dusk
  where they are lanterns (by `lightsShouldBeOn`). Triangle budget ≤ 20 k for all three together,
  measured. The sawhorse model in `Indoor.tsx` is generic and gets no changes unless the builder
  finds a per-project case.
- Server: none expected. Project progression is driven by `PROJECTS` order and `completed[]`. The
  builder confirms that with a server test, and touches `server/src/activities/` only if a
  hard-coded list is found (then it is listed in the PR).

**Risks.**
- **Placement:** the outcomes must not overlap paths, interactables or the protected zones players
  build against. They are drawn inside existing protected areas: the Town Hall facade, the
  waterfront promenade, the bridge.
- **Art bar** and triangle cost.

**Acceptance criteria.**
1. `shared/test/workshopProjects.test.ts`:
   - project order;
   - ids are unique;
   - each has 3 stage names;
   - the existing three are unchanged and first;
   - each outcome's declared footprint lies inside an existing protected area and clears
     `INTERACTABLES` by 1 m.
2. `server/test/activities.test.ts`-style new file `server/test/workshopMore.test.ts`, with lowered
   thresholds:
   - completing project 3 moves to project 4;
   - completing all six leaves the "all done" state;
   - `completed[]` survives restart;
   - the keeper line names the current project and uses the dead-end line only after six.
3. Screenshots of each outcome by day and night (`docs/screenshots/activities/projects-*`). The
   README triangle numbers and the projects list in "Building activities" are updated.
4. `npm test` and typecheck are green. No new browser suite. The existing `e2e:activities`
   (unchanged) passes once on the final tree.

---

### 5. Shadow casters culled to the view (build layer)

**Type:** performance · **Size:** S-M

**What gets measurably better.** The extra draw calls chunking added at wide views drop back. In
cycle 02 the 48 m cells cut visible build triangles (default −42%, corner −77%), but whole-frame
calls rose +18.6% at the default view and +24.1% in the Town Square. Most of the increase is in the
**shadow pass**, whose box is larger than the camera view: a chunk group off-screen still costs a
shadow draw if it is inside the light's box (README "Build pieces off screen").

**Player-visible result.** None directly; frames are cheaper where houses gather. The frame meter
line in Settings shows fewer draw calls.

**Files / areas.**
- `client/src/build/BuildLayer.tsx`: each frame, before the shadow pass, decide per chunk group
  whether its shadow can fall inside the camera view. Extrude the group's bounding sphere along the
  sun direction (towards the ground, by its height + `roofRise` max) and test it against the camera
  frustum, expanded by a small margin. Groups that fail get `castShadow = false` for that frame
  (they are already frustum-culled in the camera pass).
- This decides only whether a group casts a shadow. Receiving shadows and the fade/cut-aware depth
  material are unchanged.
- Uses the sun direction from the world lighting (read-only import of whatever `Lighting.tsx`
  already exposes; no edit to world files). If nothing is exposed, recompute it from
  `sunAngles(clock)` (shared).
- Re-run `npm run perf:baseline` (script unchanged) and commit the new `docs/perf/baseline.json`.

**Risks.**
- **Shadows popping in at the screen edge** when a group's shadow should reach into view but is
  culled. Answered by the extrusion plus margin, and by the screenshot check at low sun (07:12) and
  at four rotations.
- **Low sun lengthens shadows.** The extrusion length uses the current sun elevation, clamped.

**Acceptance criteria.**
1. `client/test/shadowCull.test.ts` (pure function extracted to
   `client/src/build/shadowCull.ts`, a new file owned by this proposal):
   - a group behind the camera view with the sun behind it → culled;
   - a group just outside the view whose shadow reaches in at low sun → kept;
   - a group in view → kept;
   - all four camera yaws.
2. `npm run perf:baseline` at the committed views, against cycle 02's `baseline.json`:
   - build-layer shadow-pass calls drop by ≥ 30% at the default view and ≥ 20% in the Town Square;
   - whole-frame calls at the default view end ≤ +10% against the **pre-chunking** before file
     (cycle 02 was +18.6%);
   - visible triangles are not worse.

   Numbers go in README and `docs/perf/baseline.json`.
3. Screenshots of the same 2,000-piece scene at `?time=0.3` and `?time=0.5`, before and after, at
   two rotations. No missing shadows at the screen edges (reviewed side by side).
4. `npm test` and typecheck are green. `e2e:built-interiors` passes once on the final tree; it is
   the suite that exercises fades and cuts with shadows.

---

### 6. Map labels that don't collide

**Type:** update · **Size:** S

**Player-visible result.** On the island map, a pinned home's label ("Fern Cottage · Ivy") and
district labels ("Residential District", "Town Square") no longer sit on top of each other. A home
label moves to the free side of its pin (right, left, above, below). If no side is free, it shrinks
to just the house name; if that still collides, only the pin shows and the name appears on tap. A
district label never moves, since it is the anchor everyone reads. On a phone the same rules apply,
with phone-size text.

**Why now.** Found by cycle 02 QA (`docs/screenshots/homes/map-pin-phone.jpg`; backlog row "Map:
home pin labels collide with district labels"). More pins will appear as homes catch on.

**Files / areas.**
- New pure `client/src/ui/lib/mapLabels.ts`: `placeLabels(fixed: Rect[], pins: {x, y, full,
  short}[], measure) → placements`. It is greedy and deterministic (by pin id), with candidate
  offsets in a fixed order.
- `client/src/ui/panels/MapPanel.tsx`: uses it, measuring text with the panel's font. Tap on a
  label-less pin shows its name (the same tooltip used for districts).
- CSS in the map's existing stylesheet.

**Risks.** Text measurement differs across browsers. The rects get a 4 px margin, and the test
uses a fixed measure function.

**Acceptance criteria.**
1. `client/test/mapLabels.test.ts`:
   - a pin next to a district label → placed on the free side;
   - a pin boxed in on all sides → short label, then pin-only;
   - two pins close together → no overlap between their labels;
   - output is deterministic for the same input;
   - district rects never move.
2. Screenshots in `docs/screenshots/homes/` replacing `map-pin-phone.jpg` and the desktop
   equivalent: a pinned home placed next to the Residential District label on phone portrait and
   desktop, with no overlap (reviewed).
3. `npm test` and typecheck are green. No browser suite. The existing `e2e:homes` map-pin check
   (unchanged) passes once on the final tree.

---

## Considered for cycle 03 and not in the slate

| Item | Why not now | Where it goes |
|---|---|---|
| Help build my home (helpers, amended D5) | M, but it rewrites the support/removal rulebook every placement uses. It should not run in the same cycle as the resolver chain and letters, which also touch the homes service. | Cycle 04, #2 |
| Hip cap / small-roof look | Real, but no QA note pins down which sizes look wrong. A screenshot sweep (2x2 to 4x4, both pitches) is a cheap QA chore this cycle, and the fix is S. | Cycle 04, #5 (after the sweep) |
| "Pulled back into the seat" edge | Not described anywhere in the repository. The likely cause is that `WorldRoom.handleMove` answers moves from a still-seated player with `correction(seated)`, so moves sent just before the server processes `stand` snap you back. It needs a reproduction first. | Cycle 04, #1 (S); QA asked to reproduce it during cycle 03 |
| Stairs | Prerequisites are met (built interiors, frame meter), but it is L. Split into an engine stage and a UI stage. | Cycle 04, #4 (stage 1); cycle 05, #1 (stage 2) |
| Joined L roofs | M-L geometry; the roof tool was just reworked twice. | Cycle 05, #3 |
| Test-suite speed | Being done now by another worker. | — |

## Provisional roadmap

Ordered by priority within each cycle. Each paragraph is enough for the next committee pass to
confirm, reorder or replace; detailed acceptance criteria get written in that cycle's file.

### Cycle 04

1. **Stand-up snap fix (maintenance, S).** Reproduce first in a server test: a seated player sends
   `stand` and then moves; moves that arrive before the stand is applied get `correction(seated)`
   and pull the character back. Likely fix: the server treats the first move beyond a small
   threshold from a seated player as an implicit stand (it frees the seat through
   `interactions.stand`, then applies the move). The client stops sending moves until the stand is
   acknowledged, so it never predicts away from the seat. This touches `WorldRoom.handleMove` and
   `LocalPlayer.tsx`. Acceptance: a server test reproducing the snap is green after the fix; seat
   exits stay walkable; one browser check (stand up and walk on the phone, no snap, the other client
   never sees the player back in the seat). If QA cannot reproduce it in cycle 03, close it.
2. **Help build my home, stage 1 (new feature, M, migration #7).** This follows the amended D5:
   - **Support rule:** a helper's piece may rest on the owner's pieces inside the home rect + 1 m;
     the owner never rests on helper pieces; helpers never rest on each other.
   - **Removal:** the owner can remove anything in the home, which cascades helper dependents, and
     the helper gets a notice. Helpers can always remove their own pieces top-down. Helper pieces
     count against the helper's cap.
   - **Invitations:** invite / accept / uninvite from the Home panel only (the player card comes
     later), up to 4 helpers. A block either way uninvites.
   - **Tests:** a property test that no sequence of helper actions can stop the owner removing their
     pieces, or a helper removing theirs, plus all existing building tests unchanged.
   - **Browser:** one small suite: invite, helper builds a wall upstairs and a chair, owner removes
     the wall under it (cascade on both), uninvite then refused.
3. **Letters, stage 2 (new feature, S-M).**
   - **Home letterbox:** a small render-only box by the home's door through the resolver chain from
     cycle 03 #3. It is not a `mailbox`-kind interactable. You read your letters there as well as at
     the Post House.
   - **Player card:** "Write a letter" to someone within chat range (a fourth route, server-checked
     by position).
   - **Reply** from the letter view.
   - **Arrival:** a gentle "a letter arrived" toast.
   - **Acceptance:** server tests for the new route and the letterbox's owner-only reads, and two
     checks added to `e2e-posthouse`.
4. **Stairs, stage 1: level-aware movement engine (update, M), behind `BUILD_UPSTAIRS`, off by
   default.**
   - **Collision:** shared collision gets an optional `level` for player state, appended to the
     schema and `PlayerStateView`. Upper-level colliders come from level-L solids.
   - **Walking surface:** `walkSurfaceAt` is extended to upper floors.
   - **Server:** `handleMove` validates level changes only across a stairs footprint. The stairs
     piece exists in the rulebook only (no palette entry yet).
   - **Unchanged:** the level-0 path is byte-identical; a property test of random level-0 moves
     before and after proves it.
   - **Acceptance:** that test, forged level jumps refused, Unstuck from level 1 to the Town Square,
     and all movement and building suites green with the flag off.
   - **Browser:** none (no UI).
5. **Small roofs and hip caps (update, S)**, from the cycle 03 screenshot sweep: tune the cap and
   ridge proportions and eave overhang for 2x2-4x4 hip and gable roofs in `meshes2.ts`. Acceptance:
   triangle counts not up, before/after sweep screenshots, `e2e:roofs` green.
6. **Workshop stage 2: glaze unlocks (new feature, M).**
   - **Unlocks:** a seventh project unlocks two glazed roof colours and two painted wall colours as
     variants of existing pieces. There is no new mesh. Locked swatches are greyed with "Made at the
     Workshop".
   - **Server:** `validatePlacement` refuses locked variants with reason `locked`.
   - **Anti-farming:** `WORKSHOP_MIN_PROFILE_AGE_MINUTES` (default 30; 0 in the existing activity
     suites' env, so today's tests are unchanged).
   - **Shared file:** this touches `BuildUi.tsx` (swatch only) and `building.ts`, so it is
     sequenced after helpers, which also touches `building.ts`.

### Cycle 05

1. **Stairs, stage 2: walking upstairs (update, M).**
   - **Stairs piece:** the stairs piece enters the palette.
   - **Client:** prediction and click-to-move get one `NavGrid` per level, joined at stairs.
     `builtCutaway` hides everything above the player's storey (the basis exists since cycle 01).
     Remote characters render at their level's height.
   - **Seats:** sitting upstairs works.
   - **Removal:** removing stairs or an upper floor with someone on it is refused.
   - **Flag:** `BUILD_UPSTAIRS` turns on by default once green.
   - **Acceptance:** one browser suite: A walks up, sits upstairs, B sees it, restart resumes A
     upstairs.
2. **Doors that close, stage 1, no latch (update, M), to the binding D6 constraints.**
   - **Door leaf:** a door leaf for built doorways opens and closes by E / tap.
   - **Exit:** exit never depends on an interaction or timing. A closed door blocks entry only.
     Movement from the home's owner-side room outward is always allowed, implemented as a one-way
     collider evaluated against the owner-only home room recorded by homes, never `enclosureAt`.
     This reuses the stairs engine's flag and equivalence-test pattern for any `resolveMovement`
     change.
   - **Acceptance:** a property test that every player inside a home can always reach outside; a
     closed door blocks only from outside; Unstuck works; town doors unaffected.
   - **Latch:** comes in a later stage, after helpers have run a cycle.
3. **Joined L roofs (update, M).** One roof over an L outline only, with one valley pair and
   rectilinear corners. It falls back to two roofs for anything else. `RoofParams` gains an
   optional outline, so old roofs are untouched and need no migration. Acceptance: geometry tests
   (watertight, heights at corners, triangles ≤ two separate roofs), the L house screenshots before
   and after, and one added roof-tool check.
4. **House 4 opens as the Seed House, with garden plots stage 1 (new feature, M).**
   - **The house:** the same pattern as the Post House (footprint unchanged), with a seed counter.
   - **Plots:** a row of shared plots behind it. Anyone can plant a seed packet from their
     collection; anyone can water once per world-day. Growth is in real days and needs waterings
     from at least 2 different players, so it can't be grown alone. Persisted, server-authoritative.
     A Gazette line when something blooms.
   - **No owned plots yet**, so there is no griefing by squatting.
   - **Acceptance:** server tests for growth and watering rules, and one small browser suite.
5. **Rain, stage 1 (update, S-M).** Shared weather from the world clock (deterministic, the same in
   every room instance), rendered as light rain on medium and high quality only, with soft
   puddle darkening; low quality shows overcast light only. Acceptance: same weather on two clients,
   frame meter numbers before and after in this machine's baseline (not real devices), screenshots
   by day and night. Snow later.

**Chores any cycle (S, no committee slot needed):**
- the world-wide online count across room instances;
- the hip/small-roof screenshot sweep for QA;
- registering cycle 03's new suites in `e2e-all.mjs` once the test-speed work merges.

## Needs the owner (unchanged)

- Real-device frame readings with the Settings meter (phones incl. Safari, a real GPU).
- Whether to verify a real Postgres / Supabase instance (hosted infrastructure).
