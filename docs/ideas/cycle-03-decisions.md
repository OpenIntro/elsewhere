# Cycle 03 — Vetting decisions

Date: 2026-11-28. Input: `cycle-03-proposals.md` (2 committee decisions, 6 proposals, a cycle 04-05
roadmap). Read-only pass on commit `7ea9bbf`: nothing was built, tested or launched. Every claim was
checked against the files named; corrections are marked **Correction** or **Missed**.

Cycle format (owner: shorter cycles):
- every approved brief is S or M;
- no two briefs own the same file;
- each brief has at most one small browser suite (≤ 5 checks) or none, and logic is carried by
  unit and server tests;
- builders run only `npm run typecheck`, `npm test` and their own suite or measurement script;
- one combined QA run covers everything else, using the "Regressions QA must watch" list.

## Verdicts

| # | Proposal | Type | Size | Verdict |
|---|---|---|---|---|
| 1 | The Post House opens (House 3) | update (world) | M | **approved with changes** → Brief PH |
| 2 | Letters, stage 1 | new feature | M | **approved with changes** → Brief L |
| 3 | Your home's guest book | new feature | M | **deferred** to cycle 04, merged with letters stage 2 ("things by your home's door") |
| 4 | The Workshop never runs dry, stage 1 | update | S-M | **approved with changes** → Brief W |
| 5 | Shadow casters culled to the view | performance | S-M | **approved with changes** → Brief S |
| 6 | Map labels that don't collide | update | S | **approved** → Brief M |

Five approved: one new feature, three updates, one performance item. No migration (next free stays
**#7**, reserved for helpers). One new browser suite in total (`e2e:posthouse`, owned by L).

**Why the guest book waits:**
- It needs the resolver chain, a route in `WorldRoom.handleInteract` and a door-side object on built
  homes. Letters stage 2's home letterbox (cycle 04) needs exactly the same three things, so they
  should be built once, by one builder.
- It has a gap the proposal missed (below).
- Running a third new interaction path in the homes area alongside Post House and Letters, under a
  single QA run, is the riskiest combination on the slate.

## Rulings on the committee's two decisions

| Decision | Ruling | Reason |
|---|---|---|
| **House 4 = the Seed House** (garden plots), cycle 05 | **Confirmed.** | A shared "together" activity with real-day growth; no ownership, so no squatting; one public house per cycle (D1). Binding lessons from this cycle's Post House: keep the footprint, check the terrain pad (see PH), and keep the door wide enough for click-to-move. |
| **Who you may write to**: (1) owner of a pinned home, (2) anyone who has written to you, (3) someone in the Post House with you now | **Confirmed, amended.** | (a) Route 1 uses the pin **as the sender sees it** (`homes.wireFor(home, senderProfileId).pinned`), so a block, which already hides the pin (D3), also closes this route. (b) Route 2 holds while a letter from them is still in your inbox (not deleted). (c) Route 3 counts only players in the **same room instance** as the sender, inside the Post House. Counting other instances would reveal people the sender cannot see, which is a presence leak. (d) One neutral refusal text for "no route", "receive switched off", "blocked either way", "recipient banned" and "no such recipient": *"This letter can't be delivered."* Distinct reason codes exist for tests and logs only, never in the client message, so a sender cannot learn that someone blocked them or switched letters off. "Pigeonhole full", the caps, "out of range" and "you're muted" stay specific: they are about the sender or reveal nothing personal. (e) No read receipts, no "delivered" signal, no online status anywhere in letters. The sender gets only "Posted." |

## Evidence and reasoning per proposal

### 1. The Post House — approved with changes (Brief PH)

Checked:
- `shared/src/world/buildings.ts`: `cottage()` gives 6 x 5.5 m and `doorWidth: 1.05`; `home()`
  grows the house to 7.6 x 6.8 with a 1.9 m door.
- `shared/src/world/terrain.ts` l.163-195: building pads, below.
- `shared/src/world/interiors.ts`: `InteriorPurpose` l.45, `SPECS` l.490, apron l.584.
- `client/src/world/arch/buildings.ts` l.406.
- `shared/src/world/interactables.ts` l.220: the door name is derived.
- `client/src/player/pathfinding.ts`: cell 0.5, margin 0.1.
- `shared/test/interiors.test.ts` l.96-98: closed houses still assert "future home"; houses 4/5 keep
  passing.

Findings:
- **Missed: making House 3 enterable re-levels the terrain around it.** Every `enterable` building
  gets a pad: flattened over the footprint + 0.9 m and blended back over another **3.5 m**. That ring
  reaches past the area where building is refused (footprint and apron + 1 m). Existing player
  pieces there keep their stored `y`, so they could float or sink, and "steep ground" answers could
  change. PH must prove the height change outside the no-build area is under 2 cm. Otherwise it adds
  a per-building pad blend so the change stays inside it.
- **Missed: a 1.05 m door is too narrow for click-to-move.** With radius 0.4 + nav margin 0.1 the
  grid needs 1.0 m of clearance at a 0.5 m cell centre, leaving 5 cm of tolerance. Every other
  walk-in door is 1.9-2.3 m. Widening is safe: the apron's half-width is `doorWidth/2 + 1.1`, and
  placement is already refused within 1 m of the apron. So up to a 3.05 m door, the new apron stays
  inside the old no-build margin and no existing legal piece can end up inside it. PH widens the
  door (1.6-1.9 m) and proves both points in a test.
- **Changed interface with Letters:** PH ships no stations and no server code. It ships the room,
  furniture and the two anchors; Letters owns everything interactive (see "PH ↔ L interface"). This
  removes the "not sorted yet" placeholder branch, which both builders would otherwise have edited in
  `server/src/activities/index.ts`.
- `worldDataHash` changes. `scripts/server-integration.mjs` (l.240) computes its fingerprint from
  shared data, so it follows automatically (QA watches it).

### 2. Letters, stage 1 — approved with changes (Brief L)

Checked:
- `server/src/persistence/index.ts` l.141/492-499: `MailRepository` has only `add` and `list`; there
  is no delete, count or ownership query.
- `server/src/interactions/index.ts` `mailboxInRange`: requires a resolved interactable of kind
  `mailbox`, so a `letters:` id can never be served (confirmed).
- `server/src/homes/index.ts` l.74-90: `get`, `list` and `wireFor(home, recipient)` exist and
  filter pins per viewer.
- `server/src/activities/index.ts` l.775-800: unknown station kinds fall to the default branch,
  which opens a panel.
- `server/src/services.ts` l.66-77.

Findings:
- **Missed:** delete, inbox count and the cap need SQL that `MailRepository` lacks. L writes its
  own `server/src/letters/repository.ts` on `persistence.sql` (as `homes/repository.ts` does) and
  does not edit `persistence/index.ts`.
- **Missed:** the leaks covered by the ruling above (neutral refusal, same-instance co-presence,
  pin as the sender sees it).
- Read state and the receive switch go in the existing world kv / set tables. That is fine: mail
  itself is not partitioned per world (README limitation) and only `default` exists.
- Size M holds once the Post House art is someone else's.

### 3. Your home's guest book — deferred (cycle 04)

Checked:
- `shared/src/world/interactables.ts` l.435: a single resolver slot.
- The two registrants: `server/src/building/index.ts` l.240 and `client/src/build/sync.ts` l.250.
- `server/src/rooms/WorldRoom.ts` `handleInteract` l.443-463.

**Missed:** the server's only wall check is `sameSpace`, which knows the town's interiors, not built
houses. A book "just inside the doorway" with a 1.9 m radius could be signed through the wall from
outside. The cycle 04 brief must require the signer to be inside the owner-only home room (from
`server/src/homes`) or on the doorway. Otherwise the design is sound: it stays off
`state.activities`, and owner removal and send-side blocks are written as new code.

### 4. The Workshop never runs dry, stage 1 — approved with changes (Brief W)

Checked:
- `shared/src/activities.ts`: `PROJECTS` l.345. `keeperLine` (tinkerer) already names the current
  project and says "Every project on the list is done" only when there is none, so **no edit to
  `keeperLine` is needed**.
- `server/src/activities/index.ts` l.207/223/561/594/868: progression is generic, by
  `PROJECTS[project.index]`.
- `client/src/activities/Outdoor.tsx` l.197-199.
- `client/src/activities/Indoor.tsx` l.420-460.

Findings:
- **Correction:** the sawhorse model is **not** generic. `projectGeometry` in `Indoor.tsx` has a
  case for each of the three projects, so W must add the three new stage models there. Without them
  the sawhorses would show nothing while the town works on project 4.
- **Changed:** "decorative benches that aren't seats" would be a false affordance on an island where
  every bench can be sat on, and outcome models have no colliders, so people would walk through
  them. The waterfront outcome uses a stone fire ring with lantern posts and planters instead: no
  seat-shaped objects and nothing knee-high to walk through.
- Live worlds that have finished all three projects (index 3) pick up project 4 at once. That is
  intended, and checked in a test.

### 5. Shadow casters culled to the view — approved with changes (Brief S)

Checked:
- `client/src/world/Lighting.tsx` l.43-99: the shadow box is a square of radius
  `hypot(halfW, halfH) + 3` around the view focus, larger than the view, which confirms the
  premise. The sun direction is `env.keyDir` (read-only import).
- `client/src/build/BuildLayer.tsx`: `BUILD_CHUNK_M` 48 l.179; `castShadow` set once per mesh
  l.504.
- README l.491-503: the cycle 02 table, +18.6% / +24.1%, and the explicit "per-pass culling is a
  later item".

Findings:
- Setting `castShadow` per frame is valid: three.js reads it at render.
- **Changed:** the target "whole-frame calls at the default view ≤ +10% against the pre-chunking
  file" depends on keeper routes, which the README says swing calls by up to ~70 in the Town
  Square. The gate is therefore on the **build layer's shadow-pass calls**, which `buildRender.passes`
  already counts per pass. Whole-frame numbers are reported, not gated.

### 6. Map labels that don't collide — approved (Brief M)

Checked: `client/src/ui/panels/MapPanel.tsx` (SVG; pin `<g data-testid="map-home-…" data-label>`
l.160-173), `client/src/ui/ui.css` l.1033-1035, the backlog row from cycle 02 QA. Accurate as
written. The `data-testid` / `data-label` attributes `e2e:homes` reads must stay.

## PH ↔ L interface (two builders, parallel)

This is the contract both builders code against:

- **Interior:** id `house_3` (building id unchanged), purpose `'post'` (appended to
  `InteriorPurpose`).
- **Anchors** (walkable standing spots, facing the thing): `entrance`, `desk` (in front of the
  writing desk), `pigeonholes` (in front of the pigeonhole wall), `counter`.
- **Furniture:** `FurniturePiece` kinds `pigeonholes` and `post_counter` (new); desk + chair (the
  chair is the room's one seat).
- **PH ships no `STATIONS`, no station kinds, no server code and no panel.** Until L merges, the
  Post House is a furnished room with nothing to use, which is honest.
- **L appends to `shared/src/activities.ts`:**
  - two `StationKind` members, `post_desk` and `post_slots`;
  - two `STATIONS`: `station_post_desk` (anchor `desk`, name "Writing desk", prompt "Write a
    letter") and `station_post_pigeonholes` (anchor `pigeonholes`, name "Pigeonholes", prompt
    "Your pigeonhole").
  - Both use `interiorId: 'house_3'`.
- **Build order for L:** write and test the letters service first, against an injected `inReach`
  predicate (server tests do not need the world data). Append the `STATIONS`, the panel cases and
  the browser suite only after rebasing on PH: `interiorAnchor` throws on unknown anchors at module
  load.
- **Merge:** PH strictly before L.

## File ownership

Exclusive owners; everything not listed is read-only for all five.

| Owner | Files |
|---|---|
| **PH** | `shared/src/world/buildings.ts`, `shared/src/world/interiors.ts`, `shared/src/world/terrain.ts` (only if the pad override is needed), `client/src/world/arch/walkin.ts`, `client/src/world/arch/furniture.ts`, `client/src/world/arch/buildings.ts`, new `shared/test/postHouse.test.ts`, new `client/test/postHouseNav.test.ts`, new `docs/screenshots/posthouse/` |
| **L** | new `server/src/letters/**` (service + `repository.ts`), `server/src/activities/index.ts` (one branch delegating `post_desk` / `post_slots`), `server/src/services.ts`, `server/src/http/admin.ts`, `client/src/activities/Panels.tsx` (two station cases), new `client/src/ui/panels/LettersPanel.tsx`, new `client/src/ui/letters.css`, `client/src/ui/panels/SimplePanels.tsx` (`HomePanel`), new `client/src/net/letters.ts` (or equivalent client store + `snapshot().letters`), new `scripts/e2e-posthouse.mjs`, new `server/test/letters.test.ts` |
| **W** | `client/src/activities/Outdoor.tsx`, `client/src/activities/Indoor.tsx`, new `shared/test/workshopProjects.test.ts`, new `server/test/workshopMore.test.ts`, new `docs/screenshots/activities/projects-*` |
| **S** | `client/src/build/BuildLayer.tsx`, new `client/src/build/shadowCull.ts`, new `client/test/shadowCull.test.ts`, `docs/perf/baseline.json` |
| **M** | `client/src/ui/panels/MapPanel.tsx`, new `client/src/ui/lib/mapLabels.ts`, new `client/test/mapLabels.test.ts`, the `.map__*` rules in `client/src/ui/ui.css` (no other rule in that file), `docs/screenshots/homes/map-pin-*` |

**Shared files:**

- **`shared/src/activities.ts`:** append-only. L appends 2 `StationKind` members and 2 `STATIONS`;
  W appends 3 `PROJECTS`. No edits to existing lines.
- **`shared/src/protocol.ts`, `shared/src/config.ts`:** append-only (L only: messages, and
  `rateLimits.letter`).
- **`package.json`:** one line (L: `e2e:posthouse`).
- **`scripts/e2e-all.mjs`:** one `SUITES` entry appended at the end (L: `posthouse`,
  `POSTHOUSE_PORT` 2675).
- **`scripts/lib/**` and every existing `scripts/*.mjs`:** owned by the test-speed worker this
  cycle. Builders use them unchanged and as they find them (helpers, screenshot scripts,
  `perf-baseline.mjs`); a missing view gets a new small `scripts/shots-<brief>.mjs`.
- **README / ARCHITECTURE:** each brief edits only its own paragraphs.
  - PH: Interiors / Residential bullets, the "Houses 3-5" mentions.
  - L: a Letters paragraph under Homes and its Testing row.
  - W: the Workshop row and the projects list in Building activities, and the triangle note.
  - S: the "Build pieces off screen" section and table.
  - M: the Homes map sentence.

**Merge order:** M → S → W → PH → L.

**Common rules:**
- Real multiplayer only; server-authoritative.
- Player text: sanitize + filter + caps; refused while chat-muted; rate-limited; reportable.
- Procedural assets; desktop and phone; zero console errors.
- "Twice in a row" means two consecutive green runs.
- No AI or model names anywhere.

---

### Brief PH — The Post House opens (House 3), M

**Goal.** House 3 becomes a walk-in Post House: a small furnished room with a writing desk,
pigeonholes and a counter. It shows a "Post House" sign and lamplight at night, and works with the
cutaway, footsteps, indoor audio and click/tap-to-move like Houses 1-2.

**Scope in.**
1. `buildings.ts`: `house_3`:
   - `enterable: true`, `futureHome: false`, name "The Post House";
   - **footprint 6 x 5.5 m kept** (no `home()` / `grown`);
   - `doorWidth` 1.6-1.9 m (pick what the facade takes).
2. `interiors.ts`:
   - `'post'` appended to `InteriorPurpose`;
   - a `POST` spec with the anchors in the interface above;
   - furniture: desk, chair (one seat), counter, pigeonhole wall, parcel shelf, plant, rug;
   - lights;
   - `SPECS.house_3 = POST`.
3. Furniture art: `pigeonholes`, `post_counter` in `furniture.ts`, in the clay / painted-wood
   style, **≤ 2,500 triangles together**. Walk-in shell via `walkin.ts`.
4. `client/src/world/arch/buildings.ts`: drop the future-home dressing for house_3 only; add a
   hanging "Post House" sign (procedural lettering, as the town's signs).
5. **Terrain pad.** Measure `terrainHeight` before/after on a 0.25 m grid over the ring between the
   no-build boundary (footprint and apron + 1 m) and footprint + 4.4 m. If any change exceeds 2 cm,
   add a per-building pad option in `terrain.ts` (e.g. `padBlend`) so all of the change stays
   inside the no-build boundary, and use it for house_3 only.

**Scope out.**
- Stations, letters, server code, panels (Brief L).
- Houses 4-5.
- Any other building's data.

**Acceptance criteria.**
1. `shared/test/postHouse.test.ts`, anchors and seat:
   - every anchor and the seat are reachable from each spawn point through the door (method of
     `shared/test/interiors.test.ts`);
   - the seat exit is walkable;
   - the walls block;
   - `spaceAt` inside is `house_3`;
   - `sameSpace(desk, outside)` is false.
2. The same file, nothing else changed: Houses 4 and 5 are still closed with `futureHome: true` and
   "a future home" door names, and every other building's position, size, yaw and door width equal
   a frozen copy in the test.
3. The same file, protected zones: the `house_3` footprint zone is unchanged, and the new door apron
   lies inside the old apron grown by 1 m (so no previously legal piece is inside it).
4. The same file, terrain: the largest `terrainHeight` change outside the no-build boundary is
   ≤ 0.02 m (with the pad override if needed). The measured value goes in the test as a comment.
5. `client/test/postHouseNav.test.ts`: a `NavGrid` built over the Residential District finds a path
   from each spawn point to the `desk` and `pigeonholes` anchors through the door. Each path segment
   is walkable by `resolveMovement`.
6. Existing `shared/test/interiors.test.ts`, `world.test.ts` and `world-reach.test.ts` pass
   unchanged. `npm test` and typecheck green.
7. Screenshots in `docs/screenshots/posthouse/`, reviewed:
   - exterior by day and night;
   - interior by day and night on desktop and phone portrait;
   - the cutaway at two rotations.

   Use `scripts/interior-screenshots.mjs` unchanged if it picks the room up; otherwise a new
   `scripts/shots-posthouse.mjs`. Review bar: a sibling of Houses 1-2, the pigeonholes readable, no
   future-home dressing, the triangle count stated.
8. No browser suite of its own. Walking in is covered by L's `e2e:posthouse` check 1 and by QA.

---

### Brief L — Letters, stage 1, M

**Goal.** At the Post House desk you write a private letter (≤ 400 characters) to someone you may
reach. Only they can read it, at their pigeonhole. They can delete or report it and can switch
letters off. Letters respect blocks, never leak presence and never enter World Memory or the Gazette.

**Scope in.**
1. **New `server/src/letters/`**, a service with `RoomHooks`, registered in `services.ts`. Its
   dependencies are persistence, moderation, homes (read-only: `list`, `wireFor`), the room registry
   and an injectable `inReach`.
2. **Storage.**
   - Rows go in `mail_notes` with `mailbox_id = 'letters:<recipientProfileId>'`.
   - Own `repository.ts` on `persistence.sql`: insert, list for recipient, count, delete by id where
     the box matches, oldest-read eviction.
   - Read ids live in a world set `letters:read:<profileId>`; the receive switch in world kv
     `letters:off:<profileId>`.
   - No migration.
3. **Send rules**, in this order:
   - the sender is in reach of `station_post_desk` (range + same space);
   - the sender is not chat-muted (specific text);
   - text goes through `sanitizeMultiline` + `maskProfanity`, is non-empty and ≤ 400 (specific
     text);
   - rate limit `letter`;
   - caps (specific texts): 5 per sender per real day, 1 per sender→recipient per real day;
   - the recipient exists, is not banned, has letters on, is not in a block relation either way,
     and is reachable by a route as ruled above. Every failure here answers the **same** text:
     "This letter can't be delivered." Reason codes are distinct internally;
   - inbox at 50: evict the oldest read letter, or refuse with "Their pigeonhole is full" if all 50
     are unread;
   - store; answer "Posted."; push `S2C.lettersWaiting {count}` to the recipient's sessions only.
4. **Reading and actions.**
   - `letterList` needs reach of `station_post_pigeonholes`; listing marks letters read.
   - `letterDelete` is recipient-only.
   - `letterReport` files a normal report with the text as evidence (rate limit `report`).
   - `lettersReceive {on}` sets the switch.
   - `letterRecipients` returns the routes the sender has right now (pinned-home owners as the
     sender sees them, reply senders, same-instance co-present players). It never filters by the
     recipient's switch or blocks beyond what D3 already hides.
5. **Protocol** (append): `C2S.letterSend {to, text}`, `letterList`, `letterDelete {id}`,
   `letterReport {id}`, `letterRecipients`, `lettersReceive {on}`; `S2C.letters`,
   `S2C.letterRecipients`, `S2C.lettersWaiting {count}`, `S2C.letterResult {ok, text}`.
6. **Stations and wiring.**
   - Append the stations per the interface.
   - `server/src/activities/index.ts`: one branch routing `post_desk` / `post_slots` interacts to
     the letters service.
   - `admin.ts`: `GET /api/admin/letters?profile=` (read-only).
7. **Client.**
   - `LettersPanel.tsx`: write view with the recipient list from `letterRecipients` and the
     pigeonhole view. A `Sheet` with `peek`, paper tone.
   - Two cases in `Panels.tsx`.
   - `HomePanel`: "N letters waiting at the Post House" and a **Receive letters** switch; the
     "Letters" planned card is replaced by the working line.
   - `snapshot().letters = {waiting, inbox: ids}`.
8. **No memory, no Gazette.** No letter id, text or count is recorded anywhere but `mail_notes` and
   the read/switch keys.

**Scope out.** Home letterbox, player-card route, reply button, arrival toast (cycle 04);
attachments; letters between worlds.

**Acceptance criteria.**
1. `server/test/letters.test.ts`, routes and refusals:
   - a letter is accepted via each route: pinned home, reply, same-instance co-presence;
   - co-presence in **another** room instance is refused;
   - a pinned home whose owner blocked the sender is refused;
   - each of these is refused with the identical client text and a distinct internal code: no
     route, switch off, blocked either way, banned, no such profile;
   - each of these is refused with its own text: muted, out of range / wrong side of the wall, the
     two caps, pigeonhole full.
2. Same file, privacy:
   - only the recipient lists, reads and deletes;
   - a report carries the text as evidence;
   - HTML comes back as text and profanity is masked;
   - after a run of sends, the memory service received no event with a letter id or text, and the
     Gazette input is unchanged;
   - nothing the sender receives differs between an online and an offline recipient.
3. Same file, persistence and security:
   - a restart keeps letters, read state and the switch;
   - a forged `mailRead` / `mailSend` with `mailboxId: 'letters:<id>'` is refused;
   - `letterList` returns only the caller's inbox.
4. `npm test` and typecheck green.
5. `npm run e2e:posthouse` (new, `POSTHOUSE_PORT` 2675, desktop A + Pixel 7 touch B, fresh data
   dir; registered at the end of `e2e-all.mjs` `SUITES`) passes twice in a row with **five checks**:
   1. A walks into the Post House by tap-to-move; the cutaway opens; the desk prompt shows.
   2. B makes and pins a home (protocol helpers as `e2e-homes` uses them). A writes to B from the
      desk, and B's Home panel shows "1 letter waiting".
   3. B reads it at the pigeonholes. A third page C gets nothing from forged `letterList` /
      `mailRead`.
   4. B blocks A. A's next letter is refused with "This letter can't be delivered."
   5. Zero console errors on every page.
6. README: a Letters paragraph under Homes and the Testing row.

---

### Brief W — The Workshop never runs dry, stage 1, S-M

**Goal.** Three more town projects after the bunting, each changing the island for good:
1. window boxes on the Town Hall's front windows;
2. a stone fire ring with lantern posts and planters on the waterfront;
3. lanterns along the Mossy Bridge.

The keeper names the current project; "Every project on the list is done" returns only after all six.

**Scope in.**
1. Append three `PROJECTS`: `hall_windowboxes`, `waterfront_firering`, `bridge_lanterns`, each with
   three stage names.
2. `Outdoor.tsx`: three outcome groups in the town kit's style; lanterns lit by
   `lightsShouldBeOn`. **≤ 20,000 triangles for all three**, measured. No colliders; nothing
   seat-shaped or knee-high in walkable space.
3. `Indoor.tsx` `projectGeometry`: stage models on the sawhorses for the three new projects.
4. No server, `keeperLine` or interactable changes. If a server test shows otherwise, stop and
   report it; do not edit `server/src/activities/index.ts`, which L owns.

**Scope out.** Unlocks, the profile-age rule, new seats or stations.

**Acceptance criteria.**
1. `shared/test/workshopProjects.test.ts`:
   - order, unique ids, three stage names each;
   - the original three are unchanged and first;
   - each outcome's declared footprint (exported from a small data block in the test, or from
     `Outdoor.tsx` if pure) lies on a path, deck or facade where building is refused (`buildableAt`
     false) and clears every `INTERACTABLES` position by ≥ 1 m.
2. `server/test/workshopMore.test.ts` (lowered thresholds):
   - finishing project 3 starts project 4;
   - a world loaded at `index: 3` with three completed starts project 4;
   - finishing all six gives the "all done" state and the dead-end keeper line;
   - `completed[]` survives a restart.
3. Screenshots of each outcome by day and night (`docs/screenshots/activities/projects-*`) and of
   each sawhorse stage, reviewed against the existing lanterns/vane/bunting. README projects list
   and triangle numbers updated.
4. `npm test` and typecheck green. No browser suite.

---

### Brief S — Shadow casters culled to the view, S-M

**Goal.** Build-layer chunk groups whose shadow cannot reach the view stop casting in the shadow
pass, taking back most of the draw calls chunking added at wide views.

**Scope in.**
1. New pure `client/src/build/shadowCull.ts`: given a group's bounding sphere, its height, the sun
   direction (`env.keyDir`, read-only) and the camera view (frustum, or view rectangle on the ground
   plus margin), decide whether the group's shadow can fall inside the view.
   - Extrude the sphere along the sun direction to the ground; clamp the length at low sun.
   - Add a margin of ≥ 2 m.
2. `BuildLayer.tsx`: before each render, set `castShadow` per chunk group from (1); groups in view
   always cast.
   - Receiving shadows and the fade/cut-aware depth material are unchanged.
   - `buildRender.passes` keeps counting per pass.
3. Re-run `npm run perf:baseline` (script unchanged) and commit `docs/perf/baseline.json`.

**Scope out.** The world's own meshes, chunk size, adaptive quality.

**Acceptance criteria.**
1. `client/test/shadowCull.test.ts`, for all four camera yaws:
   - a group outside the view with its shadow falling away → not cast;
   - a group just outside the view whose shadow reaches in at low sun (07:12) → cast;
   - a group in view → cast;
   - sun below the horizon (moon light) → in-view groups cast and the rule still holds.
2. `npm run perf:baseline` passes twice in a row. Against cycle 02's committed `baseline.json`, at
   the committed views:
   - build-layer **shadow-pass** calls drop ≥ 30% at the default view and ≥ 20% in the Town
     Square;
   - visible build triangles are not worse.

   Whole-frame calls are reported in the README table (not gated: the keeper routes move them).
3. Screenshots: the 2,000-piece scene at `?time=0.3` and `?time=0.5`, before and after, two
   rotations, side by side. No shadow missing at the screen edges (reviewed). Use a new
   `scripts/shots-shadowcull.mjs` if no existing script fits.
4. `npm test` and typecheck green.

**Orchestrator ruling (during the build).** The ≥ 30 % / ≥ 20 % shadow-pass gate in criterion 2 is
withdrawn: the builder's probe showed its premise was wrong. The shadow pass already drew about the solid
groups the main camera draws (default 98 vs 97, Town Square 122 vs 122), so turning off whole groups cannot
reach it while groups in view must cast. The accepted result is the measured one (about −12 % default,
−8 % Town Square, −37 % corner on build shadow-pass calls, no on-screen shadow lost; README "Rendering
cost"), the change is kept, and finer-grained culling goes to the backlog. The perf script's spawn-alignment
race (an emptied room was disposed, so the measuring player joined a new room at spawn 0) is fixed in the
same brief.

---

### Brief M — Map labels that don't collide, S

**Goal.** Pinned home labels on the island map never overlap district labels or each other.

**Scope in.**
1. New pure `client/src/ui/lib/mapLabels.ts`:
   `placeLabels(fixed: Rect[], pins: {id, x, y, full, short}[], measure) → {id, text, x, y, anchor} | {id, pinOnly: true}`.
   - Candidate sides in a fixed order: right, left, above, below.
   - Then the short label; then pin-only.
   - Greedy by pin id; 4-unit margin.
2. `MapPanel.tsx` uses it. District labels never move. A tap on a pin-only marker shows its name
   with the existing `<title>` / tooltip. Keep `data-testid="map-home-…"` and `data-label` exactly.
3. `.map__*` rules only in `ui.css`.

**Acceptance criteria.**
1. `client/test/mapLabels.test.ts`:
   - a pin next to a district label is placed on the free side;
   - a boxed-in pin gets the short label, then pin-only;
   - two close pins: no overlap;
   - deterministic output;
   - district rects never move;
   - a pin at the map edge stays inside the view box.
2. Screenshots replacing `docs/screenshots/homes/map-pin-phone.jpg` and the desktop one: a pinned
   home next to the Residential District label, phone portrait and desktop, no overlap (reviewed).
3. `npm test` and typecheck green. No browser suite.

---

## Regressions QA must watch

| Brief | What could break | Where to look |
|---|---|---|
| PH | Terrain and pieces near House 3 (floating/sunk pieces, steep-ground refusals); click-to-move into the new door; the door-seal sweep over every door; world fingerprint | `e2e:combined` (door sweep, restart), `e2e:interiors`, `e2e:doors` (Post House door now in the audit), `e2e:homes` (Residential District), `server-integration` (fingerprint follows shared data), `e2e:acceptance` |
| L | Public mailboxes and mail panel; activity panels; Home panel; rate limits; reports | `e2e-ui` (mailbox flow), `e2e:activities` (station panels), `e2e:homes` (Home panel), `e2e:posthouse` |
| W | Workshop progress and restart; sawhorse models; outdoor projects at night; keeper lines | `e2e:activities` (project finished by both), `e2e:combined` (workshop progress across restart), screenshots |
| S | Missing or flickering shadows at screen edges and at low sun; fades and cuts in shadow | `e2e:built-interiors`, `npm run perf:baseline`, a visual pass at `?time=0.3` |
| M | The map-pin check and the phone map | `e2e:homes` (map pin check reads `data-testid` / `data-label`), `e2e:phone` |

## Roadmap sanity check (cycles 04-05)

| Item (committee slot) | Note |
|---|---|
| C4-1 Stand-up snap fix | **Keep** (S). Reproduce in a server test first and close if QA can't reproduce it. Prefer the server-side implicit stand. Making the client wait for an acknowledgement adds a visible delay on every stand-up. |
| C4-2 Helpers stage 1 (migration #7) | **Keep**, on the amended D5 rule; property test for both owner and helper removals. |
| C4-3 Letters stage 2 | **Keep, merged** with this cycle's deferred guest book into one "things by your home's door" brief. That brief introduces the resolver chain and the built-home "inside or on the doorway" check, then adds the home letterbox and book. The player-card route follows the same-instance rule. |
| C4-4 Stairs stage 1 engine | **Reorder to cycle 05.** It edits `shared/src/building.ts` (`walkSurfaceAt`, level colliders) in the same cycle as helpers (support rules in the same file). |
| C4-5 Small roofs and hip caps | **Keep** (S), only if the QA sweep produces concrete sizes that look wrong; otherwise drop. |
| C4-6 Workshop stage 2 (glaze unlocks) | **Keep, after helpers** (`building.ts`); fine in cycle 04 if merged after helpers, else cycle 05. |
| C5-1 Stairs stage 2 | **Reorder to cycle 06**, following stage 1. |
| C5-2 Doors stage 1 (no latch) | **Keep, after the stairs engine** (it reuses that flag and the equivalence-test pattern for `resolveMovement`). Exit never depends on an interaction. |
| C5-3 Joined L roofs | **Keep.** |
| C5-4 Seed House + plots | **Keep** (ruling above): same footprint/terrain/door checks as PH. |
| C5-5 Rain stage 1 | **Keep**: same weather in every instance from the clock; the perf baseline before and after. |
| Chores | **Keep** the world-wide online count. **Drop** "register cycle 03 suites later": L registers its suite in this cycle. |

## Needs the owner (unchanged)

- Real-device frame readings with the Settings meter (phones incl. Safari, a real GPU).
- Whether to verify a real Postgres / Supabase instance (hosted infrastructure).
