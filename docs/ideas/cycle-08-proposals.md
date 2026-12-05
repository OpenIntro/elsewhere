# Cycle 08 — Ideas committee proposals

Date: 2026-11-30. Read-only pass on the cycle 07 tree (`463b8e1`, "menu boards with ordering"), while
QA is still running on it. Nothing was built, tested or launched. **Everything this file says about
cycle 07 is unverified until QA reports**, and if QA finds regressions in JP (jump) or MN (menus), its
fixes go ahead of every brief below.

Sources:
- `README.md` (Controls, Environment variables, Menu boards, Not verified / known limitations);
- `docs/ARCHITECTURE.md`, `docs/DEPLOY.md`, `fly.toml`;
- `docs/ideas/` (all cycles, with the most weight on `cycle-07-proposals.md`, `cycle-07-decisions.md`
  including the owner requests JP, ML and MN, and `backlog.md`);
- `docs/screenshots/ui/390x844-05-hud.jpg` (the phone HUD a newcomer sees: "1 here");
- code read to size the work:
  - client: `client/src/ui/{Onboarding,Hud}.tsx`, `client/src/ui/panels/{SettingsPanel,PlayerCard}.tsx`,
    `client/src/player/{picking,indoorClick}.ts`, `client/src/game/{device,gfxProfile,GameCanvas}.ts(x)`,
    `client/src/characters/CharacterPreview.tsx`;
  - server: `server/src/index.ts`, `server/src/http/{api,admin}.ts`, `server/src/moderation/index.ts`,
    `server/src/building/index.ts` (`adminRemove`, `adminRemoveProfile`),
    `server/src/activities/index.ts` (notice board), `server/src/persistence/migrations.ts` (1-7;
    `reports.status`, `profiles.last_seen_at`, `activity_notes`, `world_kv`, `world_sets`).

Format as in cycles 06-07: sizes are for one builder, **S ≤ 1.5 builder-days, M 2-4, L 5+**. Each
brief gets at most one browser suite of ≤ 5 checks (desktop + Pixel 7 touch, `launchBrowser`). Every
candidate keeps the binding rules: server authority, validated and moderated player text, rate limits,
no secrets in the client, no simulated players or activity, one machine and one process, desktop and
phone.

## Where we are

**What changed outside the code.** The game is **live on one small Fly.io machine**
(`shared-cpu-1x`, 1 GB, PGlite on a 1 GB volume) and real visitors are arriving. The owner plays on a
Pixel phone in Chrome. That changes the committee's priorities in three ways:

1. **Moderation is now real work, and today it is REST-only.** Every moderation tool needs the
   `ADMIN_TOKEN` in an `Authorization` header (`curl`). The owner plays on a phone. When something
   rude shows up in the world, there is no way to act on it from the game.
2. **A newcomer on a phone arrives alone.** They see "1 here". The collective features (fountain
   3/8/20 distinct players, two rune stones, the bell chorus of three, the Workshop's distinct-player
   stages) need people present at the same time. We may not fake company. So we need honest ways to
   bring real people together, and honest signs that real people were here.
3. **We can finally measure phones.** Frame rate on a real phone has never been read. Real phones now
   visit. The Settings meter already measures; nothing collects the reading.

**Leftovers handed to us** (from cycle 07 and the brief):
- clicking a closed roof from outside walks you in through the door;
- on the intro, the skip tap can land on "Log in" (`Onboarding.tsx`: the skip is on `pointerdown`,
  and the click that follows lands on the choices that have just appeared under the finger);
- a navigation pocket in House 4's back garden;
- "Edit character" and the profile card open a second WebGL context on phones (guarded by
  `SafeCanvas`, but still there);
- no jump button on phones (double-tap only);
- Space no longer interacts;
- only player-built pieces can be stood on;
- menu prices are display-only (no currency, D4);
- guests and accounts have identical privileges;
- never measured: real-phone frame rate, WebKit / iPhone, a hosted Postgres.

**The owner's standing signals** (from previous cycles): building should be easy, there must be room
to grow, small verified steps. In cycle 07 the owner made three requests (jump, "you have a letter",
menus with ordering), all about everyday play and shops.

**What we do not have.** We have no player feedback, no visitor numbers and no retention data, beyond
the fact that visitors are arriving. Nothing below claims otherwise.

## Candidates

| Code | Name | Area | Size (builder-days) | Needs owner |
|---|---|---|---|---|
| **MO** | Moderate from inside the game | leftovers / live safety | M (3) | yes: who is a moderator |
| **GA** | Gatherings: "I'll be there" | new thing to do together | M (3-4) | no (one policy call offered) |
| **AR** | A warmer arrival on phones | onboarding / retention | S-M (2) | no |
| **QL** | Four leftovers: roof click, intro tap, House 4 pocket, one WebGL context | quality | M (2.5-3) | no |
| **PR** | Phone readings (opt-in frame-rate reports) | quality / performance | S-M (1.5-2) | yes: consent wording and data kept |
| **JB** | A jump button on phones | quality / controls | S (1) | yes: a new on-screen button |
| **SH** | Open for business: shop hours and shops on the map | depth for shops | S-M (2) | no |
| **RP** | Repaint a placed piece | depth for building | S-M (2) | no |
| **SD** | House 4 opens as the Seed House (shared garden plots) | together / world | M-L (4-5) | no |
| **WL** | Winter lights on the Town Square | world / atmosphere | S (1-1.5) | no (owner may veto the theme) |
| **CU** | A gentle currency, so menu prices mean something | depth for shops | L (6+) | **yes: D4** |

---

### MO. Moderate from inside the game

**Pitch (the owner as a player).** I'm walking through town on my phone and someone has put up a
sign with a slur on it, or someone is spamming chat. I tap them. Their player card has a small
**Moderator** row that only I can see: *Mute 1 h*, *Remove from the island* (kick), *Ban*, and
*Remove their pieces*. On a piece, the remove tool says **Remove (moderator)**. Under Settings, a
**Reports** list shows open reports (newest first, with the evidence that is already stored) and a
*Resolved* button. I never type a token on my phone.

**Why now.** The world is live with real visitors. The tools exist (`moderation.sanction`,
`revokeSanction`, the kick, `building.adminRemove` / `adminRemoveProfile`, the notes removal, the
reports list), but only behind `ADMIN_TOKEN` over REST. On a phone, that means no moderation at all.

**What it touches.**
- Server:
  - `server/src/moderation/index.ts`: a new `isModerator(profileId)`; new room message handlers
    `modSanction`, `modKick`, `modRemovePieces`, `modResolveReport`, `modListReports`, registered
    through the service's lifecycle hook (the MN pattern, so `WorldRoom.ts`'s routing is not edited);
    an audit line per action.
  - `server/src/building/index.ts`: the `remove` permission check accepts "owner or moderator", and
    a moderator removal goes through `adminRemove` (the cascade, notices and stand-ups stay as they
    are).
  - `server/src/env.ts`: `MODERATOR_PROFILES` (comma-separated profile ids).
  - `server/src/http/admin.ts`: `GET /api/admin/moderators`, so the token holder can check the list.
- Shared: `protocol.ts` / `config.ts` appends.
- Client:
  - `PlayerCard.tsx` (the moderator row);
  - a new `client/src/ui/panels/ReportsPanel.tsx`;
  - `SettingsPanel.tsx`: the "Reports" entry and a copyable "Your island id", so the owner can find
    their own profile id;
  - `client/src/build/actions.ts`: the remove-tool label only.
- Storage: none new. `reports.status` already exists (`'open'`). Resolving sets it to `'resolved'`
  plus a `details` suffix. **No migration.**

**Server authority and abuse.**
- Every moderator action is checked on the server against the env list, for the session's own
  profile. The client's row is only a convenience.
- Only **registered** profiles can be moderators (a guest token is a weaker credential). A listed
  guest id is ignored, with a warning at boot.
- Moderators cannot sanction themselves or another moderator.
- Rate limit: the `build` bucket for removals, a new small bucket for sanctions.
- Every action is written to the sanctions table (`created_by = mod:<profileId>`) or to a
  `world_events` audit kind that **never reaches the Gazette or World Memory**.
- No token, key or secret reaches the client.
- The reports list goes only to moderator sessions. It contains the evidence players already
  submitted (chat lines, sign text), so it is private data: never broadcast and never cached
  across sessions.

**Size.** M, about 3 builder-days (mostly wiring and tests: the actions already exist).

**Risks.**
- **A stolen moderator session is powerful.** Mitigated by: registered accounts only, the existing
  login lockout, and the audit trail. Revoking is one secret change (`fly secrets set`, which
  restarts the server).
- **Kicking or banning by mistake on a small touch target.** Every action asks for confirmation, and
  a ban needs a reason.
- **Env list vs a table.** An env list needs a restart to change. That is acceptable for one or two
  people, and it keeps the grant out of the game's own reach.

**Dependencies / conflicts.** Shares `PlayerCard.tsx` with QL (QL changes the portrait, MO adds a
row; QL merges first). Shares `SettingsPanel.tsx` with PR (different functions). Shares
`server/src/building/index.ts` with SH and RP if they are chosen (different functions).

**Needs owner.** Yes. **"Which profiles are moderators? Recommended: only your own registered
account, set with `fly secrets set MODERATOR_PROFILES=<your island id>`."**

---

### GA. Gatherings: "I'll be there"

**Pitch.** At the Town Hall, or from the Gazette's new **What's on** tab, I post a gathering: a short
title ("Building a pier together", "Piano night"), a place from a list (Town Square, Café, Town Hall,
Workshop, Waterfront, Cove Meadow, or *my home* if I have one) and a time in the next seven days, shown
in each viewer's own local time. Others tap **I'll come**. The count is real. When it starts, everyone
who said they'd come and is online gets one gentle note ("Piano night is starting at the Café — Show
me"), and the map marks the place for the hour. Afterwards the Gazette says how many people actually
were there, counted by the server from real presence. If nobody came, it says nothing, or says so.

**Why now.** A newcomer arrives alone. The honest answer to an empty world is to help real people
arrive **at the same time**: the owner can tell friends "Tuesday 8 pm at the café". It also feeds the
collective features (fountain, runes, bell chorus), which need people together. The "event listings
with I'll come" idea has been parked since cycle 01 ("after homes"); homes shipped in cycle 02.

**What it touches.**
- New `shared/src/gatherings.ts`: the rules, caps, places and `validateGathering`.
- `protocol.ts` / `config.ts` appends.
- New `server/src/gatherings/index.ts`.
  - Storage, **without a migration:**
    - `activity_notes` with `board_id = 'gatherings'`: the text holds the server's JSON
      re-encoding `{title, place, startsAt}`, and `expires_at = startsAt + 1 h`;
    - RSVPs in `world_sets` (`gathering:<id>`).
  - Because gatherings live in `activity_notes`, the existing `GET/DELETE /api/admin/notes?board=`
    already lists and removes them, and Report works through the notes path.
- `server/src/services.ts`: one line.
- `server/src/gazette/templates.ts`: one template ("N people gathered at the Café for …"), fed only
  by the attendance the server measured.
- Client:
  - a new `client/src/ui/panels/GatheringsPanel.tsx` (opened from a "What's on" tab in
    `GazettePanel.tsx`);
  - `MapPanel.tsx`: a marker during the hour;
  - the start note goes through the existing toast queue (the ML deferral rule against the helpers
    invite applies).

**Server authority and abuse.**
- The title is ≤ 48 characters and goes through `sanitizeText` + `filterText`. It is refused while
  chat-muted, banned or build-banned, and it is reportable with the text as evidence.
- One upcoming gathering per profile.
- The start time must be at least 15 minutes and at most 7 days away, and is stored as a server UTC
  epoch. The client sends a time, but the server re-validates the window.
- The place is an enum, never free text, and "my home" is checked against the homes service.
- **Profile age:** only profiles at least 30 minutes old may post, the `WORKSHOP_MIN_PROFILE_AGE`
  pattern. This is the abuse lever instead of a guest/account split. Anyone may say "I'll come".
- In a block relation (either way), the gathering is hidden from the other person, and they cannot
  RSVP.
- The RSVP count is shown, never the list of names (the poster sees the names, as they would in
  person).
- Attendance is the number of distinct profiles the server saw inside the place during the hour.
  Nothing is simulated, and a gathering of zero is not announced.
- No browser notifications, push or email: in-game only.

**Size.** M, about 3-4 builder-days.

**Risks.**
- **Time zones and the in-world clock.** Gatherings use **real** time (people must meet). The world
  clock is 48 minutes per day. The panel must say "your time" clearly so nobody confuses the two.
- **Spam.** One per profile, the age rule, the filter and Report. Admin removal already exists.
- **Disappointment when nobody comes.** The poster sees "I'll come" counts beforehand. After an
  empty hour the note simply expires, with no public "0 came".

**Dependencies / conflicts.** Owns `GazettePanel.tsx` (a tab) and `MapPanel.tsx` (a marker), which no
other slate brief touches. AR reads GA's "next gathering" through a fixed message (`S2C.gatheringNext
{title, place, startsAt} | null`), agreed in the brief. AR merges after GA, or ships without that
line.

**Needs owner.** No. The committee recommends the 30-minute profile-age rule instead of
"accounts only" (see owner question 3).

---

### AR. A warmer arrival on phones

**Pitch.** I open the link on my phone, make a character and arrive in the Town Square.
- **A better first hint.** The hint in the middle of the screen tells me what I actually need:
  - *Tap the ground to walk* (today the touch hint only mentions the joystick);
  - *Tap a thing or a person to use it*;
  - *Double-tap to jump*;
  - *Pinch to zoom*.
- **An "On the island today" card.** A small dismissible card under the hint, built only from real
  numbers:
  - "4 people visited today · 1 here now";
  - "Next gathering: Piano night, Café, 20:00 your time" (if GA is in);
  - the latest Gazette headline;
  - "The fountain needs 2 more people today" (from the real collective state).
  - If nothing happened, it says "Quiet today. You might be the first." It never invents company.
- **"Keep your place" (guests only).** Later, the first time I place a piece, make a home or send a
  letter, one gentle note offers "Keep your place: make an account (your character and builds come
  with you)". It shows once, is dismissible, and never blocks play. Clearing my phone's browser data
  today loses a guest's profile without warning.

**Why now.** Real first-time visitors are arriving, mostly on phones (the owner is one). The current
touch hint (`Hud.tsx` `ControlsHint`) predates tap-to-walk being the main way to move and predates
jump. The "1 here" HUD alone reads as "empty". Real aggregates ("4 visited today") are honest and
tell a newcomer that the place is used. The onboarding rule "no tutorials, no missions" is kept:
this is one card and one hint, not a quest log.

**What it touches.**
- Client:
  - `client/src/ui/Hud.tsx`: the `ControlsHint` text and the card mount;
  - a new `client/src/ui/TodayCard.tsx`;
  - `client/src/ui/localState.ts`: the "seen today" and "keep your place shown" prefs;
  - a new pure `client/src/ui/keepPlace.ts` (when to offer).
- Server:
  - a new session-authenticated `GET /api/today` in `server/src/http/api.ts` (append);
  - a small `server/src/memory/today.ts` computing:
    - visitors today: `COUNT(*) FROM profiles WHERE last_seen_at ≥ start of the real day (UTC)`;
    - online now: the sum over rooms, already in `/api/health`;
    - the latest Gazette title;
    - the fountain's remaining distinct count;
    - GA's next gathering if present.
  - The result is cached for 60 s.

**Server authority and abuse.**
- The endpoint returns aggregates only: no names, no ids, no positions.
- It requires a session and uses the `rest` rate limit.
- The counts include only real profiles (keepers are not profiles).
- "Visitors today" counts profiles, so one person with three guest tabs counts three. The card
  therefore says "visited", not "people you might meet". Stated plainly in the brief.

**Size.** S-M, about 2 builder-days.

**Risks.**
- **The card adds HUD over the world on a 390 px phone.** It reuses the hint's slot, only shows
  while the hint shows, and is gone after the first walk or 16 s. Checked with `elementFromPoint`
  against the joystick, the action button and the camera buttons, as ML did.
- **The "visitors today" boundary.** UTC midnight is not the visitor's midnight. The brief should
  say "in the last 24 hours" instead, which is simpler and honest.

**Dependencies / conflicts.** Reads GA (optional line). The only slate brief in `Hud.tsx`. Does
**not** touch `Onboarding.tsx` (QL owns the intro tap fix).

**Needs owner.** No.

---

### QL. Four leftovers: roof click, intro tap, House 4 pocket, one WebGL context

**Pitch.**
1. **Roof click.** Tapping the roof of a closed building no longer marches me inside through its
   door. The roof means the building: I walk to its door and stop outside it, with the door prompt
   showing. A tap on the open ground behind it, past the roof, still walks there.
2. **Intro tap.** Tapping to skip the title no longer logs me into the "Log in" form by accident:
   the tap that skips is never the tap that chooses.
3. **House 4 pocket.** The back garden of House 4 no longer swallows tap-to-move routes or leaves
   me in a corner I can't route out of.
4. **One WebGL context.** On a phone, opening someone's profile card or Edit character no longer
   starts a second 3D view next to the world.

**Why now.** All four were named by cycle 07 QA or the owner. Two of them (the intro tap and the roof
click) hit exactly the first-time phone visitor who is arriving now. The second WebGL context is the
kind of thing that kills a real phone's tab (we have only seen it in emulation).

**What it touches.**
1. **Roof click:** `client/src/player/picking.ts`.
   - A camera ray that meets a closed building's roof volume (town buildings from
     `shared/src/world/buildings.ts`; built rooms through `isHiddenIndoors`) before the ground
     resolves to "approach the door" instead of the ground point under the roof.
   - `indoorClick.ts` is unchanged (that handles clicks made from inside).
2. **Intro tap:** `client/src/ui/Onboarding.tsx` `Intro` / `AuthChoice`. The choices ignore pointer
   activations for 350 ms after they appear, or the skip moves to `pointerup` and swallows the
   following `click`. Keyboard skip is unchanged.
3. **House 4 pocket:** **reproduce first.** It is a NavGrid / fence-corner issue, like the House 1
   pocket analysed in cycle 01.
   - The fix is either a fence collider nudge in `shared/src/world/` with the level-0 fixture
     procedure from cycle 07 if any recorded move changes, or a NavGrid-side rule in
     `client/src/player/navigation.ts`: never route into a dead-end pocket you are not in.
   - **If SD (Seed House) is chosen, SD owns this item instead.**
4. **One WebGL context:**
   - **Profile card:** on phones, `PlayerCard.tsx` uses the existing flat preview (the
     `SafeCanvas` fallback portrait, in the player's colours).
   - **Edit character:** on phones, `CustomizePanel.tsx` renders the 3D preview inside the world
     canvas, a scissored second scene in the same context (`GameCanvas.tsx`), instead of a second
     `<Canvas>`.
   - Desktop keeps today's previews.
   - If the scissored view proves risky, the fallback is the flat preview in Edit character too,
     with "Turn" buttons that rotate it in 2D.

**Server authority and abuse.** All four are client-side or world collider data. The movement rules
are unchanged, unless item 3 changes a collider: then the cycle 07 fixture re-record procedure
applies, with its 1.5 m diff rule.

**Size.** M, about 2.5-3 builder-days. Items 1-2 are under a day together. Item 3 is unknown until
reproduced (cap: 0.5 day, else report and park). Item 4 is about a day.

**Risks.**
- **Roof click:** must not break clicking an interactable through an open cutaway, the door itself,
  or a doorway (covered by the existing `e2e:interiors` and `e2e:posthouse` checks).
- **The scissored preview:** shares the world's renderer state (tone mapping, shadows). Hence the
  fallback above.

**Dependencies / conflicts.** `PlayerCard.tsx` with MO (QL merges first). `navigation.ts` was LU's
in cycle 07 and is free now.

**Needs owner.** No. The roof-click behaviour ("walk to the door and stop outside") is a reversible
committee call.

---

### PR. Phone readings (opt-in frame-rate reports)

**Pitch.** In Settings → Display → Performance, next to the fps line I already see, there is a
**Send this reading** button. It shows exactly what will be sent (fps, frame times, draw calls,
graphics setting, screen size, browser and its version, and the graphics chip name) and sends it once.
On phones, after about five minutes of play, a one-time quiet note asks: "Help make Elsewhere smoother
on phones like yours? Send one reading." It is one tap, or dismissed for good.

**Why now.**
- Every performance decision has been waiting for real-device numbers since cycle 02: adaptive
  quality, the phone default graphics setting, rain, finer culling.
- Real phones are now visiting, including the owner's Pixel and possibly iPhones (WebKit has never
  been seen).
- This is the cheapest way to get the first honest readings, and it needs no external service.

**What it touches.**
- Client:
  - `SettingsPanel.tsx` (`PerformanceLine`);
  - `client/src/game/perf.ts` (read only);
  - a new `client/src/ui/perfReport.ts` (build the payload, and the once-only prompt rule).
- Server:
  - `POST /api/perf-reading` (session required) in `server/src/http/api.ts`;
  - storage: a capped ring of the last 2,000 readings in `world_kv` (no migration), keyed by time,
    **not by profile**;
  - `GET /api/admin/perf` in `admin.ts`, returning the readings plus medians by device class.

**Server authority and abuse.**
- **Validation:** the payload is ≤ 2 KB, with a fixed schema. Numbers are clamped, strings are
  length-capped and stored as text (never rendered as HTML).
- **Rate limit:** 3 per profile per real day, plus the `rest` limit.
- **Readings are telemetry, not truth:** a forged reading can only pollute the owner's statistics,
  never the world. Medians and the per-profile cap limit that.
- **Privacy:** no profile id or IP is stored with a reading, and nothing is shared or sent to a
  third party.
- The graphics chip string (`WEBGL_debug_renderer_info`) is a fingerprinting signal. It is shown to
  the player before sending, and it is a separate checkbox (see "Needs owner").

**Size.** S-M, about 1.5-2 builder-days.

**Risks.**
- **It measures only what players choose to send:** a biased sample, and possibly very small.
  That's still more than zero.
- **The prompt is one more piece of UI on a phone.** It is once only, uses the toast area and has
  the ML placement rule.
- **Safari may report coarse timings.** The brief must state what Safari exposes, rather than
  guess.

**Dependencies / conflicts.** `SettingsPanel.tsx` with MO (different functions). `api.ts` with AR
(two appended routes).

**Needs owner.** Yes. **"May the game ask visitors, opt-in and at most once, to send one anonymous
performance reading, including the graphics chip name, stored on the game's own disk and readable only
with the admin token?"** This is a privacy and consent decision about the owner's players.

---

### JB. A jump button on phones

**Pitch.** On my phone, a small round **jump** button sits just above the round action button. One
tap hops me forward the way I'm facing, exactly like Space on a keyboard: onto a crate, a table, a
counter. Double-tap still works. In build mode, while seated, or with jumping switched off, the button
isn't there.

**Why now.** In stage 1, JP left the button out on purpose (minimal UI, the owner named the
double-tap) and asked QA to report whether one was needed. The owner plays on a Pixel. A double-tap
"toward the tapped point" also turns the camera-relative aim into a guess when you want to hop onto
the thing right in front of you.

**What it touches.**
- `client/src/player/TouchControls.tsx` (the button next to the action button);
- the existing jump send path in `client/src/player/input.ts` / `jumpState.ts`, called with the
  current facing, as Space does;
- `client/src/ui/ui.css`;
- `client/src/state/settingsStore.ts`: a "Show jump button" toggle, default on for touch.

**Server authority and abuse.** None new. It sends the same `C2S.jump {seq, yaw}` that Space sends.
The rate limit, airborne / seated refusals and the landing rule are all server-side already.

**Size.** S, about 1 builder-day, with 1-2 checks added to `e2e:jump` (rather than a new suite).

**Risks.**
- **Thumb crowding** at 390 x 844 and 844 x 390 near the action button and the camera buttons.
  Checked with `elementFromPoint`, as in ML.
- **Accidental jumps** when reaching for the action button. The two buttons are separated and the
  jump button is smaller.

**Dependencies / conflicts.** None in the slate (`TouchControls.tsx` is untouched by the others).

**Needs owner.** Yes, a small call, because it adds on-screen UI the JP brief deliberately left out:
**"Add a jump button above the action button on phones (with a Settings switch to hide it)?"**

---

### SH. Open for business: shop hours and shops on the map

**Pitch.** My shop's menu board has an **Open / Closed** switch that only I can flip. When it's
closed, customers can still read the menu but ordering says "Closed for now". When I tick **List my
shop on the map**, visitors see a little shop marker with my menu's title ("Fig & Kettle") while it's
open, and can walk there from the map. A first-time visitor can find the shops people actually built.

**Why now.** MN gave shops a menu and free orders, but there is no way to find a shop and no way to
say "not now". The owner's cycle 07 requests were about shops.

**What it touches.**
- `shared/src/building/menu.ts` (the open flag in the menu format, or a separate kv);
- `server/src/building/index.ts`:
  - new `setMenuOpen` / `setMenuListed`;
  - the `orderFromMenu` refusal while closed;
  - listing cleanup on removal, next to the tally-key cleanup;
- client: `MenuPanel.tsx`, `MenuEditor.tsx`, `MapPanel.tsx` (the marker), `client/src/net/menu.ts`.
- Storage: `world_kv` (`menu:open:<pieceId>`, `menu:listed:<pieceId>`). No migration.

**Server authority and abuse.**
- Owner-only toggles, with the `build` rate limit.
- The map marker shows only the menu title, which is already moderated, reportable and covered by
  admin removal. A listed shop is hidden from players in a block relation (the home-pin rule).
- No presence signal: "open" is the owner's switch, never "the owner is online".

**Size.** S-M, about 2 builder-days.

**Risks.**
- **Map clutter** if many shops list. Cap the markers shown (nearest 12) and reuse ML's
  label-collision handling.
- **An "always open" shop whose owner left the game** is fine: orders are self-service by design
  (MN call 5).

**Dependencies / conflicts.** `MapPanel.tsx` with GA, so it is not in the same slate as GA without a
merge order (SH second). `server/src/building/index.ts` with MO and RP (different functions).

**Needs owner.** No. It sharpens owner question 5 (currency).

---

### RP. Repaint a placed piece

**Pitch.** I finished "Glazes for the kiln" with the town and now want my walls in painted sage. With
the remove tool on my own wall, there's a **Repaint** button. I pick a colour from that piece's
styles, and it changes in place for everyone. No tearing down, no rebuilding the roof.

**Why now.**
- "Move tool and repaint a placed piece" has been parked since cycle 01 as "good filler".
- Glazes (cycle 06) made it matter: a house built before the unlock can only get the new colours by
  being demolished, which also takes down what rests on it.
- Repaint is the half without support-rule risk, because style does not change geometry.

**What it touches.**
- `server/src/building/index.ts`: a new `restyle` (owner check, the style exists for the kind, the
  glaze unlock rule from GZ, the `build` rate limit, a broadcast of the updated piece);
- `shared/src/building/validate.ts`: read only (reuse the style-lock check);
- `protocol.ts`: append `C2S.buildRestyle`;
- client: `client/src/build/actions.ts` and `BuildUi.tsx` (the remove-tool panel), `sync.ts` (apply
  the update).

**Server authority and abuse.**
- Owner only. A helper's piece follows the existing remove ownership: the helper repaints what they
  placed, and the host does not repaint a helper's piece.
- A locked style is refused whatever the client sends.
- Rate-limited like placement.
- Repaint carries no text, so no moderation surface.

**Size.** S-M, about 2 builder-days.

**Risks.**
- **Assert, don't assume.** The assumption that no style changes a piece's footprint or height has
  to be checked for every kind (window walls, doorways). A unit test asserts geometry is identical
  across styles. If any kind differs, it is excluded from Repaint.
- **Instanced-mesh regrouping** when a piece changes material group in `BuildLayer.tsx`.

**Dependencies / conflicts.** `actions.ts` / `BuildUi.tsx`, which no other slate brief touches.
`server/src/building/index.ts` with MO and SH.

**Needs owner.** No.

---

### SD. House 4 opens as the Seed House (shared garden plots)

**Pitch.** House 4 opens as the **Seed House**. At its counter I take one seed packet a day. Behind
it, a row of shared plots: I plant my seed, and anyone can water each plant once a day. A plant grows
over real days and only flowers if **two different players** watered it. The Gazette notes the first
bloom. No plot is owned, so nobody can squat or grief.

**Why now.**
- Proposed in cycles 03 and 07, it was deferred both times because there were other things to
  finish, not on its merits.
- It is the together feature that works **without being online at the same time**: one person
  plants in the morning, another waters in the evening. That suits a world with few, scattered
  visitors better than anything that needs a crowd.
- It also naturally owns the House 4 garden pocket.

**What it touches.**
- World data: house_4 becomes enterable, with the same footprint, terrain-pad and door-width checks
  as the Post House, plus an interior spec and the stations. This changes the world data hash, as
  expected.
- A new `server/src/garden/` (`world_kv` / `world_sets`; migration #8 only if it doesn't fit).
- Client: plot visuals by growth stage, and a panel.
- The Gazette template.

**Server authority and abuse.**
- One seed per profile per world-day, and one watering per profile per plant per world-day.
- Distinct waterers use the Workshop's 30-minute profile-age rule, so fresh guest tabs can't make a
  bloom on their own.
- No player text.
- Range and same-room checks on every station.

**Size.** M-L, about 4-5 builder-days.

**Risks.**
- **World data change next to player pieces** (the footprint is unchanged, but check it).
- **The level-0 movement fixture** if any collider moves.
- **Growth "over real days"** means the reward is slow to see, which needs an env override for
  tests.

**Dependencies / conflicts.**
- Takes QL item 3 (the House 4 pocket).
- No shared client panel with GA or AR.
- One new server service, like GA. The committee would not run two new server services on the
  live machine in one cycle.

**Needs owner.** No.

---

### WL. Winter lights on the Town Square

**Pitch.** From 1 December to 6 January, warm string lights hang between the Town Square lamp posts
and wrap the big tree by the fountain. They come on with the town lamps at dusk. Everyone sees the
same thing on the same days, because the date comes from the server.

**Why now.** It is 30 November. It is a cheap, visible sign that the world is looked after, for
visitors arriving now. It also reuses the lamp clock and the Workshop "outcome" pattern (no
colliders, placed only where building is refused).

**What it touches.**
- A new `client/src/world/WinterLights.tsx` (instanced emissive bulbs; no real lights, no shadow
  casters);
- `shared/src/clock.ts`: a `seasonOf(serverDate)` helper;
- `welcome` / world state: the server's date. This is append-only, or read from the existing server
  time in `welcome`.

**Server authority and abuse.** World decoration only, driven by server time. No player input.

**Size.** S, about 1-1.5 builder-days, with a triangle budget (≤ 5,000) and the perf baseline before
and after.

**Risks.**
- **Phone frame cost is unmeasured** (see PR). Instanced emissive geometry is the cheapest option.
- **The theme itself.** A seasonal theme is a taste call. The owner may veto it at no cost.

**Dependencies / conflicts.** None.

**Needs owner.** No (veto welcome).

---

### CU. A gentle currency, so menu prices mean something

**Pitch.** I earn a few **shells** a day just by being around and doing things with others: mending
nets, watering a plant, coming to a gathering. My menu's prices are in shells, and an order moves
shells from the customer to me. There is never real money and never anything to buy with real money.

**Why now.** Menus show prices that mean nothing, and the menu panel has to say so. The owner's own
request (cycle 07) was "lists items and prices".

**What it touches.**
- A new ledger: migration #8, an append-only `shell_ledger` with balances derived.
- Earning rules in the activities, letters and gatherings services.
- MN's order path (a transfer).
- Profile UI.
- Admin tools: reversal, and a freeze for farmed accounts.

**Server authority and abuse.** This is the hard part.
- **Farming with free guest profiles:** each guest earns a daily allowance, so 20 tabs earn 20
  times. This needs the profile-age rule at least, and probably "accounts only can receive
  transfers".
- **Transfers between alts.**
- **Inflation.**
- **Ledger integrity under one PGlite process.**

**Size.** L, 6+ builder-days for a first stage, plus design.

**Risks.** Large. It changes what the game is about (D4 said "revisit only with trading; never
money").

**Dependencies / conflicts.** Touches MN, GA, SD and SH.

**Needs owner.** **Yes (D4). "Do you want a currency at all, and if so, may it ever be earned only by
accounts, not guests?"** The committee recommends **not this cycle**. Keep "prices are for show" until
MO (moderation) is in place and there are real players to watch for farming.

---

## Recommended slate (5, plus 1 if the owner says yes)

| Merge order | Brief | Size | Why in |
|---|---|---|---|
| 1 | **QL** Four leftovers | M | Small, contained fixes that hit first-time phone visitors right now (the intro tap, the roof click), and the second WebGL context that can kill a real phone's tab. Merges first because it changes `PlayerCard.tsx` ahead of MO. |
| 2 | **MO** Moderate from inside the game | M | The world is live with strangers and the owner can only moderate with `curl`. It is the highest-value safety work, and mostly wiring existing, tested actions to a session-checked path. |
| 3 | **PR** Phone readings (if the owner agrees) | S-M | Unblocks every performance decision parked since cycle 02 (adaptive quality, rain, culling, the phone default). The sooner it is live, the sooner readings arrive. |
| 4 | **GA** Gatherings | M | The honest answer to "I arrived and nobody is here": help real people be here at the same time. No migration. |
| 5 | **AR** A warmer arrival on phones | S-M | Fixes the outdated touch hint, shows real signs of life, and offers guests a way to keep their place. Merges last because it reads GA's next gathering (it ships without that line if GA slips). |
| (6) | **JB** Jump button (if the owner says yes) | S | One `TouchControls.tsx` change, which no other brief touches. Can merge at any point. |

If the owner declines PR, **RP (Repaint)** takes its slot. It is fully independent of the slate apart
from a new function in `server/src/building/index.ts`, which MO also edits (in the `remove`
permission check, not in a new function).

**Why this slate.**
- It answers the one thing that changed: **real visitors on a live machine.**
  - Visitors can be kept safe from the owner's phone (MO).
  - Their phones get measured (PR).
  - They are greeted honestly (AR).
  - They can meet each other on purpose (GA).
  - Their first taps work as expected (QL).
- It adds exactly **one new server service** (GA) to the live process. MO, PR and AR are small
  additions to existing services. **No migration** in the whole slate (#8 stays free).
- Building depth (RP, SH) and the Seed House (SD) are good but can wait one cycle. SD deserves to be
  the headline of a cycle, and after GA we will know whether people actually come together.

**Shared files in the slate, and who goes second.**

| File | Briefs | Rule |
|---|---|---|
| `client/src/ui/panels/PlayerCard.tsx` | QL (portrait on phones), MO (moderator row) | QL first; different JSX regions |
| `client/src/ui/panels/SettingsPanel.tsx` | MO (Reports entry, "Your island id"), PR (`PerformanceLine`) | different functions; either order |
| `server/src/http/api.ts` | PR (`/api/perf-reading`), AR (`/api/today`) | appended routes; either order |
| `server/src/http/admin.ts` | MO (`/moderators`), PR (`/perf`) | appended routes |
| `shared/src/protocol.ts`, `shared/src/config.ts` | MO, GA (and AR's `gatheringNext` is GA's) | append-only blocks, one per brief |
| `server/src/services.ts` | GA (one line) | — |
| `server/src/env.ts`, `.env.example`, README env table | MO (`MODERATOR_PROFILES`) | — |
| `client/src/ui/Hud.tsx` | AR only | — |
| `client/src/ui/Onboarding.tsx` | QL only | — |
| `client/src/ui/panels/{GazettePanel,MapPanel}.tsx` | GA only | — |
| `client/src/player/picking.ts`, `navigation.ts` | QL only | — |
| `client/src/player/TouchControls.tsx` | JB only | — |
| `server/src/building/index.ts` | MO only (`remove` permission) | — |
| `scripts/e2e-all.mjs`, `package.json` | one line each per new suite | — |

**Suites (one each, ≤ 5 checks, desktop + Pixel 7 touch).**
- QL: extends `e2e:phone` or adds `e2e-leftovers` (the intro tap, the roof tap, the House 4 route, a
  WebGL context count on the phone page).
- MO: `e2e-moderate` (a moderator mutes, removes a sign, resolves a report; a non-moderator's forged
  message is refused).
- PR: unit + server tests, plus 1 check appended to `e2e-ui`.
- GA: `e2e-gatherings` (post, RSVP from the phone, the start note, the map marker, a blocked player
  doesn't see it).
- AR: 2 checks appended to `e2e:phone` (hint text, card placement by `elementFromPoint`, real
  numbers).
- JB: 1-2 checks appended to `e2e:jump`.

**Deploying.** Each merged brief is a deploy candidate only after the combined QA run. Deploying to
the live Fly machine stays the owner's step (`fly deploy`); a deploy disconnects players for a few
seconds.

## Considered and rejected (this cycle)

- **Visiting "townsfolk" to fill the empty square.** Simulated players; forbidden outright.
- **A web admin page where the owner pastes `ADMIN_TOKEN`.** It puts the master credential into a
  phone browser; MO's session-checked moderator role does the job without it.
- **Accounts-only privileges for everything.** Friction for the guest-first phone visitor; the
  per-channel profile-age rule (GA, SD) is the lighter lever.
- **A "meet me" invite link that spawns you beside a friend.** Leaks a live position; with one machine
  rarely over 50 players instances do not split friends; GA covers meeting on purpose.
- **Browser push or email reminders for gatherings.** External services and a privacy surface;
  in-game only.
- **Rain, stage 1.** Waits for PR's first phone readings; frame cost on phones is unknown.
- **Adaptive quality / a lower phone default.** Same: needs PR's data first.
- **Jump stage 2 (town crates, fountain rim).** Re-records the jump golden; wait for QA and owner
  notes on JP and JB.
- **Doors that close (stage 1).** No evidence anyone is asking; QL's roof-click fix first.
- **Hosted Postgres / Supabase.** Money and infrastructure, so the owner's call; PGlite on the
  volume works on one machine. It stays parked unless the owner raises it.
- **World-wide online count.** A standing chore; a second room only opens past 50 players.
- **Finer build culling, Rotate on an L roof, T/U roofs.** Still on the backlog; this cycle's
  building slot goes to RP/SH if any.
- **Steadier tests (cycle 07 E).** Still worth doing, as a QA chore rather than a product brief.
- **Gifts of curiosities.** Needs an accept/decline flow; better alongside SH or CU later.

## Questions for the owner (five)

1. **Moderators.** Who should have in-game moderator powers? *Recommended: only your own registered
   account, set with `fly secrets set MODERATOR_PROFILES=<your island id>` (Settings will show the
   id).*
2. **Phone readings.** May the game ask visitors (opt-in, at most once) to send one anonymous
   performance reading, including the graphics chip name, stored only on the game's own disk?
   *Recommended: yes, with the chip name as a separate tick box shown before sending.*
3. **Who may post gatherings?** Anyone whose profile is at least 30 minutes old, or registered
   accounts only? *Recommended: 30 minutes old, guests included; anyone may say "I'll come".*
4. **Jump button.** Add a small jump button above the action button on phones, with a Settings
   switch to hide it? *Recommended: yes, shown by default on touch screens.*
5. **Currency (D4).** Menus now show prices. Do you want a currency at all? *Recommended: not this
   cycle. Keep "prices are for show", and revisit once in-game moderation is live and we have seen
   real players for a few weeks.*
