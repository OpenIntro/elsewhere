# Cycle 10 — Ideas committee proposals

Date: 2026-12-06. Read-only pass on `1e2838a` ("Merge VR rework 2: top bar fits one row …"), branch
`ccr-7453f353-ir8uso`. Nothing was built, run, tested or opened in a browser (a QA run has the machine).
Every claim in the safety section was checked against the cited file and line in this tree; section 3
says what was confirmed and what was not.

---

## The page to read (for the owner)

**What we recommend.** Eight pieces of work, one builder each, all starting together:

| Code | What it is, in plain words | Builder-days |
|---|---|---|
| **Y2** | The yeti, part two: give it a cocoa from the café, three friends waving make it dance, and it says goodnight when winter ends | 2 |
| **FD** | The front door: stop a script from filling the disk with fake guests, set an honest "the island is full" limit, and close two holes in the login and chat limits | 3.5 |
| **TR** | Moderation that sticks: a ban removes every tab, rude names are refused and can be reset, and a new report is noticed | 3.5 |
| **PV** | Privacy and honest counts: nobody can follow one player's comings and goings through the public history, and one person's three tabs are never printed as three people | 3 |
| **SW** | Seasons that read on phones: snow that looks like snow on phones (now), a visible step into spring and wet-looking roofs in rain (before 1 March) | 4 |
| **EM** | Five more emotes (clap, cheer, bow, shrug, sit on the ground) and a high five both players agree to | 3 |
| **ST** | Steadier, faster tests, so every other piece is cheaper to check | 3 |
| **PC** | "Test this phone": a 30-second test drive a player can choose to run, which gives you the paired phone numbers your rain rule asks for | 2.5 |

Total about **24.5 builder-days**. No database change, no new paid service, nothing that runs outside the
one machine.

**Why.** Three things decide this cycle.
1. **The yeti has a deadline.** It only appears while snow lies, which ends with February. Y2 must land in
   January to get six weeks of use.
2. **Five safety problems were reported "must fix before more people arrive", and we confirmed four of
   them in the code and the fifth in part.** Someone with a short script can create profiles until the
   disk fills (nothing deletes them); a ban leaves a person's second tab in the world, still chatting;
   anyone can follow one named player's logins and whereabouts through the public history, even after
   being blocked; a display name can be a slur and is then printed in the Gazette, with no tool to take
   it out; and nothing limits how many people the one machine accepts. None of these has been seen
   happening. Each is cheap to fix now and expensive after it happens. They cost about 10 of the 24.5 days.
3. **Most players are on phones, and phones get the weakest snow.** SW fixes that this month and gets
   spring right before 1 March.

The fun is not crowded out: the yeti (Y2) and the emotes and high five (EM) are in. Fishing, ducks and the
Seed House are the next cycle's headline, in time for spring (section 8).

**If you want less** (five builders, about 10 days): Y2, a slimmer FD, a slimmer TR, the privacy half of
PV, and the snow half of SW. That still fixes all five "must fix" items and ships the yeti in time.
Section 6.

**What you must decide** (section 10 has the details; if you say nothing, we go with our recommendation):
1. A ceiling on how many people can be on at once (we suggest 100), with an honest "the island is full,
   try again in a few minutes", and an explicit connection limit in `fly.toml`. Will you run a short
   check script once after the next deploy?
2. A ceiling on new guest profiles across the whole island (we suggest 600 an hour), and refusing new
   profiles when the disk is 92 % full.
3. May guest profiles that never once entered the world be deleted after 7 days? (We suggest: build the
   switch, leave it off.)
4. People who share one internet connection (a family, a school) count as one for Gazette lines such as
   "a snowball fight broke out". Acceptable?
5. Do readings from "Test this phone" count towards your "about 20 phone readings" rule for rain on
   phones, and may a phone whose test drive was smooth turn rain streaks on for itself only?
6. May we install the iPhone browser engine (WebKit) in the test environment, test-only?
7. Deploying and a phone check after deploy stay yours, as always.

---

## 1. Sources

- The three seat papers of this committee (players and play; safety, trust and operations; the world,
  its look and phones), written on `1e2838a`.
- `docs/ideas/cycle-09-proposals.md` (format), `cycle-09-decisions.md` (sections 3, 8 and 9: binding rules,
  rulings R1-R28, how owner questions are put), `backlog.md`, `cycle-08-proposals.md` (SD, the "one new
  server service per cycle" guide).
- `README.md` ("Not verified / known limitations", the known limit at l. 1921-1924 that one person with
  three guest profiles can trigger the snowball line; l. 654, three guest tabs are three visitors on the
  Today card; l. 718, the Workshop's profile-age rule), `fly.toml`.
- Code read to check claims and file ownership:
  - server: `auth/index.ts`, `rooms/{WorldRoom,RoomContext,emotes,schema}.ts`, `moderation/{index,
    moderators,text,rateLimit}.ts`, `http/{api,admin,clientIp,addressLimits}.ts`,
    `persistence/{housekeeping,index}.ts`, `gazette/{index,templates}.ts`, `snowplay/index.ts`,
    `activities/index.ts` (drinks), `yeti/index.ts`, `chat/index.ts`;
  - shared: `appearance.ts` (`validateDisplayName`), `config.ts` (`rateLimits`, `auth`, `network`,
    `protocolVersion`), `modTools.ts`, `protocol.ts` (`EMOTES`), `activities.ts` (`DRINKS`), `yeti.ts`,
    `world/paths.ts` (`deck_dock`);
  - client: `player/interaction.ts`, `ui/panels/{PlayerCard,SettingsPanel}.tsx`, `ui/PerfPrompt.tsx`,
    `net/rest.ts`, `ui/panels/GazettePanel.tsx`, `world/snowCover.ts`;
  - tooling: `scripts/lib/server.mjs`, `scripts/e2e-all.mjs` (last suite port 2723), `vitest.config.ts`,
    the scripts that read `/api/memory` (`e2e-gatherings.mjs`, `e2e-yeti.mjs`, `server-integration.mjs`).

Format as in cycles 06-09: sizes are for one builder, **S ≤ 1.5 builder-days, M 2-4, L 5+**. Each
candidate gets at most one suite of **≤ 5 checks** (browser suites: desktop + Pixel 7 touch through
`launchBrowser`; server-only work: a protocol-client or REST suite), on the next free port from **2724**.

## 2. Binding rules (every candidate keeps them)

The owner's words, verbatim:
- "Do not expose private API keys or database credentials to the client."
- "Implement appropriate authentication, input validation, access controls and rate limiting."
- "Maintain server authority over shared world state and important player actions."
- "Never represent simulated functionality as working multiplayer."
- "Do not simulate multiplayer using randomly generated characters, scripted bots or fake online player
  counts."
- "Do not fabricate player activity."

Standing decisions: no currency; nothing paid, external or new infrastructure without the owner; one
machine, one process; desktop and phone; moderators are only the owner's account; phone readings are
opt-in, once, anonymous; holiday pieces stay; phone rain streaks are off by default. Plus the house rules
carried from cycle 09 (section 3 there): no new shader program or real-time light on the phone and safe
tiers, nothing new in the first frame on phones, the ≥ 8 px gap rule for new touch controls, no migration
unless a brief stops and reports, append-only wire changes.

**Candidates that touch these, flagged as owner decisions** (section 8):
- FD's world player cap **turns people away** and FD's guest ceiling and disk brake **refuse new
  profiles** (questions 1, 2). FD **changes `fly.toml`** (question 1).
- Pruning never-joined guest profiles **deletes data**, and changes DW's rule "profiles are never touched"
  (question 3).
- PV's address rule means some real households **stop counting** for Gazette moments (question 4).
- PC's per-phone "turn rain streaks on" **would relax "phone rain streaks off by default"** for that one
  phone (question 5). PC's extra reading stays inside "opt-in, anonymous": it uses the same preview and
  Send button. We read "once" as "never automatic, never asked twice", which PC keeps.
- WK **installs WebKit in the environment** (question 6).
- Rejected or not proposed because they would break a rule: e-mail per report (external service), address
  bans (stores addresses against profiles), fish or feathers as tradeable items (currency question).

## 3. Checking the safety seat's claims

Marks: **confirmed** = the scenario is real in this tree as described; **partly** = real, with a
correction; **not confirmed** = could not be shown from the code.

| # | Claim | Mark | What we saw |
|---|---|---|---|
| 1 | A guest flood can fill the 1 GB volume | **confirmed** (the mechanism); speed **unverifiable here** | `auth/index.ts:252-253` saves a new profile for every `POST /api/session/guest` without a valid token; the only brake is the per-address `auth` bucket, 10 then 0.2/s (`config.ts:85`), ≈ 17,000 a day per IPv4 address. IPv6 is bucketed per /64 (`clientIp.ts:84-88`). The tokenless join saves too (`WorldRoom.ts:259-261`), under a comment that still says "not persisted beyond this process". `housekeeping.ts:11` says profiles are never touched; guest sessions last 365 days (`config.ts:218`). The disk check (every 6 h, `housekeeping.ts:128`) only logs: nothing refuses writes. Correction: the tokenless join writes a profile but **no** sessions row. How fast a flood fills the disk depends on how many /64s one attacker can reach through Fly's edge; not checkable here. |
| 2 | Ban and kick leave a second tab connected | **confirmed** | `sessionForProfile` returns the first matching session only (`WorldRoom.ts:841-844`). The ban loop (`moderation/index.ts:256-260`), the in-game kick (`moderators.ts:247-253`) and the admin kick (`http/admin.ts:116-118`) each kick one session per room. Nothing prevents two sessions of one profile in one room. Chat checks only `chatMutedFor` (`chat/index.ts:53`); the ban is checked only at join (`WorldRoom.ts:253`). The second tab stays and talks. |
| 3 | Fly's connection ceiling, and no world-wide cap | **partly** | Confirmed: `fly.toml` has no `[http_service.concurrency]` block; the server caps rooms at 50 (`config.ts:42`, `WorldRoom.ts:187`) but has no world-wide cap; a new room opens when one fills; the join guard allows 60 at once then 1/s per address (`config.ts:91`). **Not verifiable here:** what Fly does when the block is omitted. The seat quoted defaults of soft 20 / hard 25 connections from memory. We could not check Fly's documentation, so FD is written to be right either way (section 4, FD). |
| 4 | `GET /api/memory?profileId=` lets anyone follow one player | **confirmed**, with one addition | The route has no session check and accepts `profileId` (`http/api.ts:196-212`); persistence filters actors by it (`persistence/index.ts:420`). Profile ids are in room state (`schema.ts:13`). The game's own client never sends `profileId` (`GazettePanel.tsx:196, 206`) and uses only actor names (`ui/lib/format.ts:77`). **Addition:** dropping the filter alone does not close it. The unfiltered list (200 per page, with a cursor) carries the same events with names and ids, so the block filter and a session are the real fix. **Consequence for the fix:** three test scripts read `/api/memory` with no session (`e2e-gatherings.mjs:512`, `e2e-yeti.mjs:680, 982`, `server-integration.mjs:395, 447`). They must send a token. |
| 5 | Display names skip the word filter and stay in the Gazette | **confirmed**, with one addition | `validateDisplayName` checks length, characters and a whole-name reserved list (`appearance.ts:314-324`); `containsProfanity` exists (`moderation/text.ts:58`) and nothing calls it. "Moderator Ivy" passes (squashed to "moderatorivy", not in the list). Newcomer names go into the Gazette through `player_first_visit` (`gazette/templates.ts:84, 102`). The admin router can compile issues but not edit or remove one. **Addition:** the names are also stored in every World Memory event's actors (`memory/index.ts:43`), so the public history keeps showing them; a fix must reach those too, or hide banned actors' names when served. |
| 6 | Reports arrive silently; evidence is lost | **confirmed** | `report` writes a row and answers the reporter only (`moderation/index.ts:190-211`); `ModStatusPayload` is `{ moderator: true }` (`modTools.ts:30-32`); one 500-line ring for every room (`moderation/index.ts:83, 219-220`). |
| 7 | Chat limits reset on rejoin; login lockout; limiter maps never shrink | **confirmed** | Per-action buckets are keyed by session id (`WorldRoom.ts:456`) and forgotten on leave (`moderation/index.ts:292`). `lockedOut(u.username)` is checked before the password (`auth/index.ts:299`). `RateLimiter` has no sweep (`moderation/rateLimit.ts`); `addressLimiter` is one process-wide instance (`addressLimits.ts:15`). |
| 8 | One person's tabs counted as several people | **confirmed** (already a known limit) | `onlineNow` counts sessions (`http/api.ts:43-46`); `/api/health` counts `room.clients` (`api.ts:126`); the snowball line counts profiles (`snowplay/index.ts:242-247`). README already lists it (l. 654, 1921-1924). |

## 4. Candidates

Merged where seats overlapped. Section 7 has the full ranking.

| Code | Name | From | Size | Needs owner |
|---|---|---|---|---|
| **Y2** | The yeti, part two: cocoa, a dance for three, goodnight | play Y2 | S-M (2) | no |
| **FD** | The front door: guest ceiling, disk brake, world cap, fair limits | safety 1, 3, 7 | M (3.5) | **yes: Q1, Q2, Q3** |
| **TR** | Moderation that sticks: every tab, names, reports | safety 2, 5, 6 | M (3.5) | no |
| **PV** | Privacy and honest counts | safety 4, 8 + cycle 09 known limit | M (3) | **yes: Q4** |
| **SW** | Seasons that read on phones (snow now, spring and rain before March) | world SN + SP, one owner of the tint helper | M (4) | no |
| **EM** | Five emotes and a high five | play EM | M (3) | no |
| **ST** | A steadier, faster suite | world ST | M (3) | no |
| **PC** | "Test this phone": an opt-in 30-second test drive | world PC | M (2.5) | **yes: Q5** |
| **FI** | Fishing off the dock | play FI | M (4) | no (next cycle) |
| **DK** | The duck family | play DK | M (4) | no (next cycle) |
| **SD+** | The Seed House, with winter seedlings | play SD+ (cycle 08 SD) | L (5) | no (next cycle) |
| **IC** | Ice on the fountain and creek | world IC | S (1) | no |
| **SE** | The island sounds like its weather | world SE | M (3) | needs a listener |
| **PH** | Photo mode | play PH | S (1.5) | no |
| **UM** | Umbrellas and splashes | play UM | S-M (2) | no |
| **WK** | A first WebKit pass | world WK | S-M (2) | **yes: Q6** |

---

### Y2. The yeti, part two: cocoa, a dance for three, goodnight

**Pitch.** Carry a cocoa from the café out to the Woods. Near the yeti the prompt reads "Offer cocoa ·
Snow yeti". It shuffles over, takes the mug in both paws, sips with a contented "hrrm" and wanders off
with it. Your cup is gone, as if you had finished it. If three different people wave at it within 20
seconds, it does a clumsy stomp-dance in a burst of snow that everyone near sees. When winter ends it no
longer just sinks away: whoever is near sees it yawn, wave once and curl up in its den. Through spring
the den shows a snowy hump that snores softly: "The yeti is asleep until next winter."

**Why now.** It is the only candidate with a deadline. The yeti only appears while snow lies or falls
(`YETI_RULES.winterOnly`, cycle 09 R14), which ends with February. The owner asked to "interact with it",
and cycle 09 built notice, wave, a keepsake and a snowball reaction. This adds giving it something, which
links the café to the Woods, and a moment that needs friends.

**How it works** (as the play seat wrote it, with these committee changes):
- **Shared** `shared/src/yeti.ts`: `'offer'` appended to the action, `'sip' | 'dance' | 'sleepy'` appended
  to the mood, `CONFIG.yeti` gains the offer and dance numbers and an `asleepDen` flag on the absent
  payload (optional field).
- **Server** `server/src/yeti/index.ts`: the offer is validated in the existing order and then
  `not_holding` (the held item must be a café drink or a menu order). The cup is taken through **one new
  exported function on the activities service**, `takeTreat(ctx, sid, text)`, which calls the existing
  `finishDrink`. Drinks stay owned by activities. The dance needs 3 distinct profiles waving within 20 s,
  at most once per 10 minutes. Goodnight is a `sleepy` mood at the start of the existing `leaving` phase.
  The spring den is static and is sent only while the season is spring.
- **Client** `client/src/world/{Yeti.tsx, yetiMesh.ts}`, `client/src/net/yeti.ts`: two more poses, a mug,
  the den hump and a "zzz" puff. The prompt label lives in the yeti branch of `client/src/player/
  interaction.ts`. **Y2 is the only brief this cycle that edits `interaction.ts`** (section 5).
- **Committee change:** a café drink lasts 4 minutes in the hand (`drinkDurationMs`) and the yeti may be
  far away. The prompt reads "Offer cocoa" for any drink (the server accepts any café drink or menu order),
  and the README says to look for the yeti first. The drink timer stays as it is.
- No migration, no Gazette, no World Memory, no keepsake for the dance.

**Abuse and honesty.** No text. The existing `yeti` bucket plus a per-profile offer cooldown. One person
with three guest tabs can make it dance. That gives them a yeti dance and nothing else: no record, no
count, no keepsake. The dance is never reported anywhere, so PV's address rule does not apply.

**Phone cost.** Pose swaps on the existing mesh; +1 draw call for the mug while sipping, +1 for the den
when in view in spring; ≤ 600 triangles; 0 programs; nothing in the first frame.

**Size.** S-M, 2 builder-days.

**Risks.** The yeti's winter behaviour must stay as it is (its suite and unit tests are the guard). The
spring den is a promise that it returns; the owner's winter-only ruling stands, and the den is not the
yeti.

**Dependencies.** None. Must be in the first deploy of the cycle (section 5). Owns `e2e-yeti.mjs` and
sends a session token in its two `/api/memory` reads (PV's interface).

**Suite** (`e2e:yeti2`, port 2724, `YETI_FORCE`, cover 0.6):
1. A (desktop) orders a cocoa, walks to the yeti, "Offer cocoa": the cup leaves A's hand and both A and B
   see the sip pose within 5 s.
2. A forged `offer` with empty hands, from too far, and indoors: each refused with its typed reason.
3. A, B (Pixel 7) and C wave within 20 s: all three see the dance; a fourth wave within 10 minutes gives
   no second dance.
4. Forced end of winter: the sleepy pose, then absent; `SEASON_PHASE_FORCE=early_spring` shows the den,
   and the yeti is not targetable.
5. Phone: draw calls within +2 of the yeti scene before; 0 new programs; zero console errors.

**Needs owner.** No. The den follows the owner's winter-only answer (cycle 09 item 4).

---

### FD. The front door: guest ceiling, disk brake, world cap and fair limits

**Pitch (for the owner).** A script can no longer fill the disk with guest profiles. When too many new
guests arrive at once, newcomers see "Lots of people are arriving right now. Try again in a minute."
Returning players are never refused. When the disk is nearly full, new profiles stop and existing
players keep playing. The island has a stated size: past it, "The island is full right now. Try again
in a few minutes." Nobody is ever queued, and no fake count is shown. A chat spammer gains nothing by
rejoining, and nobody can lock you out of your own account by guessing wrong passwords.

**Why now.** Safety claims 1, 3 and 7 (section 3). They share files: the join check, the guest path, the
address keys and the limiter. One builder does all three.

**How it works.**
- **Guest ceiling.** A process-wide `guestCreate` bucket in front of both ways a new guest is made
  (`createGuestSession` without a valid token, and the tokenless join). Proposed: 120 at once, 600 an
  hour, both env values. A refusal is a 429 with Retry-After and the existing `rate_limited` code. Valid
  tokens never touch it. Each refusal is logged at most once a minute, with a count.
- **IPv6 /48.** A second `auth` take on the address's /48 (`rateLimitKey48` beside `rateLimitKey`),
  looser than the /64 one (proposed 30 at once, 1 per 10 s).
- **Disk brake.** At or above `DISK_BRAKE_PCT` (default 92) on a reading younger than 10 minutes,
  refuse new guest profiles and registrations with the same honest text and log one error. Above 80 %,
  statfs is read every 10 minutes instead of every 6 hours. Nothing else stops writing.
- **The comment** at `WorldRoom.ts:259` is corrected. Tokenless-join guests stay persisted: other rows
  reference them.
- **Pruning never-joined guests (Q3).** `PRUNE_UNJOINED_GUESTS_DAYS`, default **0 = off**: guest
  profiles with `visits = 0`, older than N days, with no unexpired session in use. It goes through
  housekeeping's batches and is reported in `/api/admin/disk?dryRun=1` like the existing rules. Such a
  profile never entered the world, so nothing (piece, event, letter, note) points at it. The brief checks
  that claim with a query over every table that holds a profile id, and stops and reports if it is not
  true.
- **World cap (Q1).** `WORLD_MAX_PLAYERS` (proposed default 100) is checked in `onAuth` against joined
  players across `roomRegistry`. A reconnect within the grace period never counts against it. Over the
  cap, the join is refused with "The island is full right now. Try again in a few minutes.", through the
  existing join-error path. The client must show this text (checked in the suite).
- **`fly.toml` (Q1).** An explicit `[http_service.concurrency] type = "connections"` with `soft_limit =
  150`, `hard_limit = 200`, and a comment saying why. **This is right whatever Fly's default is.** If the
  default is low (the seat's 20/25), the block raises it above the world cap, so the cap, not the proxy,
  is what turns people away, and it does so honestly. If the default is higher or unlimited, the block sets
  a known ceiling just above the cap and costs nothing. Fly counts connections, not only game sockets
  (page loads and API calls too), which is why the hard limit sits 100 above the cap.
- **Post-deploy probe** `scripts/fly-check.mjs <url>` with `ADMIN_TOKEN`, run once by the owner. It
  prints lines to paste back: the address key the server derived and which header it came from (TR's
  `GET /api/admin/whoami`; the script says "not available" if TR is not deployed yet); whether the 11th
  guest session in a row from one address gets a 429; how long a backup download takes against the 5
  minute ceiling; and how many websockets open before a refusal, up to `hard_limit`, closed at once.
- **Fair limits (claim 7).** `chat`, `whisper`, `report`, `mail`, `appearance` and `social` are keyed by
  **profile id** in the `on()` helper (as `build`, `home` and `letter` already are); `move` and `jump`
  stay per session. The login lockout is keyed by (username, address key), plus a looser per-username
  ceiling (50 an hour). `RateLimiter.sweep()` drops buckets that are full again, and `loginFails` drops
  stale entries, every 5 minutes.
- **Seam for PV:** `RoomContext.addressOf(sid): string | undefined`. It returns the join address key,
  which is held in memory only and never stored or sent.

**Abuse and honesty.** Every refusal tells the truth and names no number it does not have. No queue, no
fake count. Address keys never leave the process.

**Phone cost.** None.

**Size.** M, 3.5 builder-days (ceiling, /48 and brake 1; cap, `fly.toml` and probe 1.5; fair limits 1).
Pruning adds about half a day if the owner wants it built (built off either way).

**Risks.** A real launch spike (a link shared widely) could hit the guest ceiling: the ceiling is
generous, logged, and an env value. A cap set too low turns people away: the same. What 100 players cost
in memory on a 1 GB machine has never been measured on Fly. The builder measures memory per client
locally with the cycle 08 load scripts and reports it; it does not decide the cap. Two tabs of one
profile now share one chat allowance, which the cycle 09 QA note already accepts.

**Dependencies.** None. PV builds on `addressOf` and merges after FD.

**Suite** (`e2e:frontdoor`, port 2725; a protocol and REST client, no browser, except check 5):
1. 121 tokenless guest creations from rotating fake addresses: the 121st gets 429 with Retry-After; an
   existing token still joins.
2. A forced statfs reading of 93 %: a new guest and a registration are refused with the text; a joined
   player keeps moving and chatting.
3. `WORLD_MAX_PLAYERS=3`: the 4th join is refused with the island-full text; a reconnect within grace is
   accepted.
4. Leave and rejoin within 10 s does not refill the chat bucket; a wrong-password flood from address X
   does not lock out the right password from address Y.
5. Desktop and Pixel 7: the island-full text is shown on screen; zero console errors.

**Needs owner.** Yes: Q1 (cap and `fly.toml`, plus running the probe), Q2 (guest ceiling and disk brake),
Q3 (pruning).

---

### TR. Moderation that sticks: every tab, names, reports

**Pitch (for the owner).** When you ban or kick someone, every tab they have open leaves, and your
message says how many ("removed from the island (2 tabs)"). A name with a slur, or one that pretends to
be staff ("Moderator Ivy"), is refused at the door: "That name isn't allowed here. Try another." For a name
that got through earlier, you can press **Reset name** on a report: the person gets a random friendly name
at once, and the old name is taken out of past Gazette issues and the history ("a newcomer"). When a
report arrives, the log shows a line and your Reports section shows a count.

**Why now.** Safety claims 2, 5 and 6. All three live in the moderation service, the moderators' tools and
the admin router, so one builder owns them.

**How it works.**
- **Every tab (claim 2).** A helper in the moderation service, `sessionsOf(ctx, profileId)`, loops the
  existing `ctx.sessionIds()` and `ctx.getProfile()`, so **`server/src/rooms/*` is not edited**. Ban,
  in-game kick and admin kick kick every session in every room. Each goes through `ctx.kick`, so none of
  them gets the reconnection grace.
- **Names (claim 5).**
  - The word filter moves to a new pure `shared/src/wordFilter.ts`. Server chat keeps using it through
    `moderation/text.ts`.
  - `validateDisplayName` refuses names that trip it (new reason `'not_allowed'`, appended) and names that
    **start with** a reserved word.
  - Names already in use are not re-checked. Only Reset name changes them.
- **Reset name.** A mod action `resetName` (appended to `ModActionPayload`) and `POST /api/admin/names/
  reset`. It sets `randomDisplayName()`, updates the live player, and is audited like every mod action.
  The same call redacts that profile's name in stored Gazette issues and in World Memory actors, replacing
  it with "a newcomer" (new additive persistence methods). **Committee decision:** redact the line, never
  remove a whole issue. Removing an issue would delete everyone else's lines.
- **Gazette compile** leaves out actors with an active ban.
- **Reports (claim 6).** One log line per report, `[report] <reason> target=<id> open=<n>`, with no text.
  An optional `openReports` on `S2C.modStatus`, re-sent to online moderator sessions when a report
  arrives. A count on the Reports header in Settings, and one toast through the existing queue. Evidence
  is kept per speaker: the last 20 lines per profile, at most 500 speakers, oldest speaker dropped first.
- **`GET /api/admin/whoami`** (admin token): echoes the address key and the header it came from, for FD's
  probe.

**Abuse and honesty.** Admin-token and moderator-only, as every mod action. Reset name can change no
one's name to anything chosen: it only picks a random friendly name. No e-mail or push (that would be an
external service: not proposed).

**Phone cost.** None in the world; a count in an existing section.

**Size.** M, 3.5 builder-days (every tab 0.5, names and filter 1, reset and redaction 1.5, reports 0.5).

**Risks.** False positives on real names. The filter matches whole words with an allow-list, and the
refusal is plain and friendly. Redaction rewrites stored JSON rows. It runs in a transaction, and tests
cover an issue with several names. The word list now ships in the client bundle; it is not a secret.

**Dependencies.** None. Owns `SettingsPanel.tsx`'s Reports section (the Reset name button sits there,
not on the player card, which EM owns).

**Suite** (`e2e:modtabs`, port 2726):
1. The moderator bans B, who has two tabs (desktop + Pixel 7) in one room: both close within 5 s; neither
   can chat after; the text says 2 tabs.
2. A name containing a listed word, and "Moderator Ivy": both refused at onboarding with the plain text.
3. Reset name on a reported profile: the live label changes for A and B; `/api/memory` and the latest
   Gazette show "a newcomer" in place of the old name.
4. A report arrives: the moderator's Reports count goes up live; a non-moderator gets no `openReports`.
5. Phone: the Reports header and the Reset name button fit at 390 px; zero console errors.

**Needs owner.** No (the moderator is still only your account).

---

### PV. Privacy and honest counts

**Pitch.** The public history (the Gazette's "World Memory") no longer lets anyone follow one person: it
needs you to be signed in as a player, it never answers "everything about profile X", and it hides
events involving anyone you have blocked or who has blocked you. "Here now" counts people, not tabs.
Gazette lines about moments ("a snowball fight broke out", "people gathered at…", the bell chorus, the
dance party) need at least two different internet connections among those taking part, so one person
with three tabs can no longer make the paper report a crowd.

**Why now.** Safety claim 4 is a real way to watch someone who has blocked you. Claim 8 is the known
limit the cycle 09 README already admits (l. 1921-1924), and the binding rule is "Do not fabricate player
activity". The game does not invent anything, but it can print one person's tabs as a crowd.

**How it works.**
- **`GET /api/memory`** (`http/api.ts`): `requireProfile`, as `/api/today`. The `profileId` filter is
  removed from the public route (an admin route keeps it if the owner ever wants it). Events with any
  actor in a block relation with the viewer are left out (`persistence.relations.list(viewer)` once per
  request). Actor `profileId`s are stripped from the response; the client uses only names. The
  `MemoryListResponse` actor type narrows (the client never read the field). The three scripts that read
  it get a token (PV edits `e2e-gatherings.mjs` and `server-integration.mjs`; Y2 edits `e2e-yeti.mjs`).
- **"Here now"** (`onlineNow`) and `/api/health` `players` count distinct profiles.
- **Moments** (`snowplay`, `gatherings`, `collective` gathering, dance party and bell chorus,
  `interactions` sat together): each needs its profile count **and** at least `MOMENT_MIN_ADDRESSES`
  (default 2) distinct address keys through FD's `ctx.addressOf`. The fountain's distinct set adopts the
  Workshop's existing profile-age rule. The README says plainly that this raises the bar and is not proof
  (a phone on mobile data and a laptop on wifi are two addresses).

**Abuse and honesty.** Address keys stay in memory and are never stored or sent. Erring towards
undercounting is the honest direction.

**Phone cost.** None.

**Size.** M, 3 builder-days (memory route 0.5; here now 0.25; five moment rules with tests 2.25).

**Risks.** Households and schools on one connection count as one for Gazette moments (Q4). The moment
rules touch five cycle 08-09 services; one builder reads them all.

**Dependencies.** **FD** (`addressOf`); merges after FD.

**Suite** (`e2e:honest`, port 2727; protocol clients):
1. `/api/memory` without a session is 401; with `?profileId=` it ignores the filter; no actor carries a
   `profileId`.
2. B blocks A: A's memory list has no event with B as an actor; C's list still does.
3. One profile with two tabs: "here now" and `/api/health` say 1.
4. Three profiles from one address throw a full snowball fight: no `snowball_fight` event; with two
   addresses, one event.
5. A gathering attended by two profiles on one address records nothing; on two addresses, it records.

**Needs owner.** Yes: Q4 (households count as one for moments).

---

### SW. Seasons that read on phones (SN + SP, one owner)

**Pitch.** At moderate snow cover, open grass reads mostly white, not straw with a wash, and on phones
the trees, shrubs and roofs whiten too, as they already do on desktop. Flower beds and the plaza's flower
cart stop blooming in the snow. On 1 March the island visibly steps into spring: greener grass, the first
fresh leaf, crocuses across the meadow, not only in clumps. In rain without streaks (phones, by default),
roofs, benches and builds go darker and the sea and fountain dull to grey, so a phone shows rain, not just
cloud.

**Why now.** It is December, snow is what the world is in, and phones (most players) get the weakest
version. 1 March is 12 weeks away, and cycle 09 QA saw that March still reads as deep winter.

**How it works.** One brief, because SN and SP share the same CPU colour path. The world seat proposed a
single owner for it; we agree.
- **New `client/src/world/tierTint.ts`** (SW owns it): a per-instance colour tint for the Phone and Safe
  tiers towards snow (`g(cover) × k`) or wet (`wetness × WET_DARKEN × 0.6`), composed. Used by
  `Nature.tsx`, the town roofs in `Architecture.tsx` and `client/src/build/BuildLayer.tsx`. It runs on
  the existing 1/32 cover step and 1/20 wetness step, never in the first frame.
- **`snowCover.ts`**: the ground's visible-cover curve `smoothstep(0.05, 0.55, cover)` and noise remapped
  to 0.55..1. The test's "linear in cover" pin becomes "monotone, ≤ MAX_BLEND, 0 at 0" with a value table.
  This is a deliberate change of a pinned contract, so the brief says so in its commit.
- **`seasonLook.ts`**: late winter ends at 0.42, early spring starts at 0.5, canopy `sqrt(p)`, 30 % of the
  phone crocus budget scattered (no cap change). Plaza flowers follow the `wildflowers` flag.
- **Water**: `Water.tsx`'s colour uniform dulls with wetness (no new program).
- **Committee decision (the seat's question):** white at 0.6 is the target. It is one constant, and the
  owner can veto it at no cost after seeing the shots.

**Abuse and honesty.** No player input; the look follows the server's weather.

**Phone cost.** 0 programs, 0 draw calls, 0 triangles. CPU: one colour upload per tinted mesh per step.
Measured against the README's Phone numbers with `perf:baseline --weather snow:1 --cover 0.6`.

**Size.** M, 4 builder-days (snow 2, spring and rain 2). The snow half ships first if time runs short.

**Risks.** Town meshes that are not instanced need a material colour multiply. The brief measures that it
changes no program key. High's shader snow and Phone's tint will not match exactly, by design. Whether
darker roofs read as "wet" needs a human look: before/after shots are part of acceptance.

**Dependencies.** None. Owns `Water.tsx` this cycle, which is why IC waits (section 8).

**Suite** (`e2e:tint`, port 2728):
1. Pixel 7 at cover 0 → 0.6 → 0: canopy and roof instance colours move towards snow and back; `programs`
   and frame calls unchanged.
2. Desktop at cover 0.6: a fixed ground rectangle's mean brightness is above the cover-0 value (reported
   with the number; the threshold is set from the shots).
3. `SEASON_PHASE_FORCE` late_winter → early_spring: grass tint steps; crocus instances ≤ the phone cap.
4. Pixel 7, rain 0.8 with phone streaks off: roof colours darken; no streak particles; `programs`
   unchanged.
5. Safe tier: colours change, no new instances; zero console errors.

**Needs owner.** No.

---

### EM. Five emotes and a high five

**Pitch.** An emote row in the player menu: **clap, cheer, bow, shrug, sit on the ground** (it stays until
you move). On someone else's card, **High five**: they see "Ivy wants a high five" with a **High five**
button for 5 seconds. If they press it, you both turn and slap hands with a little clap that everyone near
sees and hears.

**Why now.** Two emotes (`EMOTES = ['wave', 'dance']`) is too few for a world where most visitors,
especially on phones, never type. The high five is the first consented two-person gesture: the same
"both say yes" shape as snowball fights, all year, with no snow needed.

**How it works** (as the play seat wrote it, with these committee changes):
- **Shared:** `EMOTES` and `ANIM_STATES` appended; `C2S.highFive {action: 'offer' | 'accept', target?}`
  and `S2C.highFive {a, b, at}` appended. **Committee change:** no `protocolVersion` bump unless the
  builder finds an old tab crashes on an unknown anim state. Unknown states must fall back to idle, the
  cycle 08w append rule. A bump would put every open tab on the reload screen, and it is reported first.
- **Server:** `server/src/rooms/emotes.ts` takes the new emotes (the one `rooms/*` file EM may edit; FD
  owns `WorldRoom.ts` and `RoomContext.ts`). The high five is a new small hook service
  `server/src/highfive/` (the GA/SF routing pattern; one line in `services.ts`): offer in memory for 5 s;
  accept validated (offer live, both joined, no block either way, with the neutral refusal "They're not
  offering one right now.", same level, ≤ 1.8 m by server positions, different profiles); both turned and
  animated by the server; broadcast except to sessions in a block with either.
- **Client:** `characters/animation.ts` (poses), `ui/panels/PlayerCard.tsx` (High five), the emote row
  in the player menu, `audio/sfx.ts` (clap). **Committee change:** the accept is a toast with a button
  through the existing toast queue, not an action-button prompt. `interaction.ts` is Y2's this cycle; the
  action-button accept can come later.
- **Committee decision (the seat's question):** a chat-muted player keeps solo emotes, as with wave
  today, but cannot offer a high five (that reaches another person).

**Abuse and honesty.** The existing `emote` limit and auto-mute; offers live 5 s; blocked pairs never see
each other's offers; the other person always presses accept.

**Phone cost.** 0 draw calls, 0 programs (bone poses); one row of 44 px buttons in an existing sheet;
the toast through the existing queue (≥ 8 px gap rule checked).

**Size.** M, 3 builder-days. A second new server service this cycle is not added (only EM adds one).

**Risks.** Poses may not read at phone zoom (shots). The real-latency feel of the accept over mobile
data cannot be checked here.

**Dependencies.** None. Owns `PlayerCard.tsx` this cycle.

**Suite** (`e2e:emotes`, port 2729):
1. A (desktop) claps, bows and sits on the ground; B (Pixel 7) sees each anim; moving ends the sit.
2. A offers a high five to B; B's toast button accepts; both see the `highfive` anim facing each other.
3. Refusals: from 3 m, after 5 s, to a blocker (neutral text), from a chat-muted profile.
4. Phone: the emote row and the toast pass the ≥ 8 px gap rule at 390×844 and 844×390.
5. Rate limit: the 6th emote in a burst is refused; zero console errors.

**Needs owner.** No.

---

### ST. A steadier, faster suite

**Pitch.** Nothing on screen. QA gets full test passes that are reproducible, split into even slices, and
not knocked over by load or by settings left in its own shell.

**Why now.** Every brief is accepted on `e2e:all`, which now takes many hours over 48 suites. The record's
flakes (glaze, menu double tap, e2e-player, unit timeouts) trace back to load or to a check-then-tap gap.
We checked two of the seat's facts: `scripts/lib/server.mjs:187` passes the whole outer environment to
every test server, and `vitest.config.ts` sets no `testTimeout`.

**How it works** (the world seat's six items, each separately mergeable): a hermetic server environment
with an allowlist and `E2E_SERVER_ENV`, recorded in each result; `query('walkTo', x, z)` in
`client/src/net/debug.ts` (the server still validates every move), used by `hop()` for travel legs while
tap-focused suites keep real taps; `testTimeout: 20_000` and a forks knob; `--slice k/n`, longest-first,
`--max-load`, `--resume` and per-suite load averages in `e2e-all.mjs`; a `--plan winter`; README Testing
rows and the stale rain line.

**Abuse and honesty.** `walkTo` is a debug query that is already installed in the production build's
debug hook. It sends ordinary moves that the server validates, so it gives a modified client nothing it
lacks today.

**Phone cost.** None.

**Size.** M, 3 builder-days.

**Risks.** Changing `hop()` touches 40 suites at once: the opt-out `{ viaTaps: true }` and one full pass
before merging. Its before/after numbers need a quiet machine, so the builder books one with QA.

**Dependencies.** None. Merges first, so the combined QA run uses it. Other briefs add their suite line to
`e2e-all.mjs`'s list; ST owns the scheduler code around it.

**Suite.** No new browser suite. Its acceptance: two full `--jobs 2` passes before and after (wall-clock,
retries, failures against load); `--repeat 3` on glaze, menu, homes and snowplay at load ≥ 10; `npm test`
with four busy-loop burners (count of 5 s timeouts before and after); a `--slice 1/3` + `2/3` + `3/3` run
covering every suite exactly once; a suite with `WEATHER_FORCE` exported in the shell no longer sees it.

**Needs owner.** No.

---

### PC. "Test this phone": an opt-in 30-second test drive

**Pitch.** Settings → Display gets **Test this phone (30 s)**. It measures three 8-second windows, each
labelled on screen as a local preview: as you play now, with rain streaks, and with snowflakes. Then it
says "smooth / some stutter / heavy" for each. Then it offers the usual reading preview and **Send**,
which sends one reading with the three paired results. Nothing is sent without Send.

**Why now.** Phone rain streaks stay off until there are about 20 phone readings. The readings that come
in passively never compare streaks on and off on the same phone. One test drive gives exactly that
comparison, and it gives the owner something to ask friends with iPhones to do before 1 March.

**How it works.** `client/src/ui/PerfPrompt.tsx` (the button lives in its `PerfSendControl`, so PC does not
edit `SettingsPanel.tsx`, which TR owns); an optional `segments` field appended to the reading
(`shared/src/perfReading.ts`); `client/src/world/Snowfall.tsx` gets a local `previewMode` that never
touches the weather store or the HUD chip, respects the GPU-fault memory, the 8 s rule and Reduce
motion; the admin summary gets the median paired difference per device class
(`server/src/http/perfReadings.ts`).

**Abuse and honesty.** It is clearly a preview on your own screen. It changes nothing shared and invents
no weather and no activity. The reading is the same opt-in, anonymous reading with the same preview.

**Phone cost.** Nothing unless tapped. During the drive, the existing snowfall program (+1 program if the
page has not built it yet, +1 draw call, ≤ 600 points) for 16 s, then hidden. Never while a context-loss
flag is set.

**Size.** M, 2.5 builder-days.

**Risks.** The snowfall program compile on a fragile phone is the thing being measured. The drive is
guarded, and it reports a "heavy" result rather than retrying.

**Dependencies.** None.

**Suite** (`e2e:testdrive`, port 2730):
1. Pixel 7: the drive runs three labelled windows; the HUD weather chip and the weather store never
   change.
2. Nothing is sent without Send; after Send, one reading with three segments arrives at the server.
3. With a context-loss flag set, the button is disabled with a reason.
4. Safe tier: the rain and snow windows are skipped and say so.
5. Desktop: the admin summary shows the paired difference; zero console errors.

**Needs owner.** Yes: Q5.

---

### FI. Fishing off the dock (next cycle)

**Pitch.** On the dock or the shore sand, facing the sea, "Cast a line". A float bobs a few metres out,
visible to everyone. After 8-45 s it dips: tap within about 2 s to reel in a mackerel, a crab, an old boot
or a message in a bottle, then let it go. A Catch book in Things fills a page per kind. The catch depends
on the season, the hour and the weather (more bites in rain).

**Why it waits.** It is the best new activity proposed (the first reason to stay in one place, honest for
one person and better for two), and it is strongest in spring rain. This cycle it would be a third editor
of `interaction.ts` (with Y2 and EM's accept) and a second new server service beside EM's. Next cycle it
owns `interaction.ts`. Committee decisions carried: catch and release only (nothing kept but the book
page; keeping fish raises trade and currency questions), the server draws bite and catch, a per-day cast
cap, the optional Gazette line only from ≥ 2 distinct profiles and PV's address rule. `deck_dock` exists
(`shared/src/world/paths.ts:208`).

**Size.** M, 4 builder-days. **Suite** (5 checks, forced `FISHING_BITE_MS`): cast on the dock and refused
inland; a reel after the window misses; both clients see the float; a block hides the other's float;
phone ≤ +2 calls, 0 programs.

---

### DK. The duck family (next cycle)

**Pitch.** From March to November a mother duck and four ducklings paddle along the bay and the stream.
Crumbs from a tub on the Boathouse porch make them follow you in a line until the crumbs run out.

**Why it waits.** It is built by extracting the yeti's movement core into a shared creature helper. That
edits `server/src/yeti/index.ts`, which Y2 owns this cycle. After Y2 merges, DK can do the extraction
safely, and spring is when the ducks arrive. Committee decisions carried: ducks (the only creature that
follows you); no Workshop gate for stage 1; never counted, never in the Gazette or World Memory.

**Size.** M, 4 builder-days. **Suite** (5 checks): ducks absent in winter, present in spring by day;
crumbs make them follow, and they stop at a door; another player's crumbs take them; the yeti suite
passes unchanged after the extraction; phone ≤ +1 call.

---

### SD+. The Seed House, with winter seedlings (next cycle)

**Pitch.** House 4 opens as the Seed House: sow a seed, anyone waters any tray once a day, seedlings that
two different people watered are planted out from 1 March, and they flower when watered by at least two
people (rain counts as one).

**Why it waits.** L (5 days), a new interior and a new service. The winter-seedling stage only pays off if
it ships in December, which this slate cannot fit beside the must-fix work. Next cycle it is the spring
headline, as plain SD (planting and watering from March), with the seedling stage kept for next winter.

**Size.** L, 5 builder-days. **Suite** (5 checks): the door and interior pass the Post House checks; sow,
water by two profiles, plant out at a forced early spring; a bloom needs two waterers older than 30
minutes; phone triangle and call budget.

---

### IC. Ice on the fountain and the creek

**Pitch.** In deep winter with cover ≥ 0.4 the fountain's jets stop, its basin and the creek turn to pale
ice, and their sounds go quiet. Visual only.

**Why it waits.** SW owns `Water.tsx` this cycle (rain dulling). IC is one day and fits beside SE next
winter, or as a reserve after SW merges if a builder is free before mid-February. **Size.** S, 1.
**Suite** (≤ 5): frozen at a forced deep winter and cover 0.6; thawed at late winter; calls can only fall;
programs unchanged on Phone; the ambience gains drop.

### SE. The island sounds like its weather

**Pitch.** Fewer birds in deep winter, insects only in warm months, birds hush in rain, wind with snow,
footsteps crunch on snow, rain patters on the roof indoors.

**Why it waits.** "The rain sound has never been listened to", and nobody here can listen. It is worth
building when someone will listen to the generated pack before it ships. **Size.** M, 3. **Suite** (≤ 5,
offline audio harness): layer gains by season and weather; the snow surface under cover ≥ 0.3; node
counts within budget; the indoor patter only indoors; the WAV pack written.

### PH. Photo mode

**Pitch.** A camera button: the HUD fades, names are hidden by default, the shutter saves a PNG (with a
small mark) or opens the phone's share sheet. Nothing is uploaded.

**Why it waits.** The top bar was just reworked to fit one row for every combination of pills (VR rework
2). A new button there needs its own fit pass. Good for next cycle. **Size.** S, 1.5. **Suite** (≤ 5):
capture produces a PNG of the canvas size; names hidden by default; the button fits at nine phone sizes;
no `preserveDrawingBuffer`; zero console errors.

### UM. Umbrellas and splashes

**Why it waits.** It is useful only from March, it is dressing rather than an activity, and it appends a
field to the room schema (`server/src/rooms/schema.ts`). That is a `rooms/*` edit and changes the
full-state encode. **Size.** S-M, 2. **Suite** (≤ 5): the stand appears only in rain; the umbrella clears
indoors and when the rain stops; others see it; a splash on a wet landing; +1 call at most.

### WK. A first WebKit pass

**Pitch.** An opt-in `e2e:webkit` smoke suite with Playwright WebKit and an iPhone descriptor: onboarding,
the top bar fit, the touch buttons not overlapping, the build id, audio unlock, WebGL tier, zero console
errors.

**Why it waits.** It needs WebKit and its system libraries installed in the environment (no Playwright
browser cache was found). That is the owner's call (Q6). It is still not a real iPhone. **Size.** S-M, 2.
**Suite** (≤ 5): as listed in the pitch.

---

## 5. Recommended slate (eight builders)

| Merge slot | Code | Name | Size | Why in |
|---|---|---|---|---|
| 1 | **ST** | A steadier, faster suite | M 3 | Makes every other acceptance cheaper; merging first means the combined QA run uses it |
| 2 | **FD** | The front door | M 3.5 | Must-fix 1 and 3, plus 7; PV builds on its seam |
| 3 | **TR** | Moderation that sticks | M 3.5 | Must-fix 2 and 5, plus 6 |
| 4 | **Y2** | The yeti, part two | S-M 2 | The deadline: must be live by mid-January |
| 5 | **PV** | Privacy and honest counts | M 3 | Must-fix 4, plus 8; after FD |
| 6 | **SW** | Seasons that read on phones | M 4 | Snow on phones now, spring before 1 March |
| 7 | **EM** | Five emotes and a high five | M 3 | Better every encounter, all year, without typing |
| 8 | **PC** | "Test this phone" | M 2.5 | The evidence for the rain-on-phones rule, before March |

Total ≈ **24.5 builder-days**. **All eight start in parallel from `1e2838a`.** The only ordering
constraint is PV after FD. **No migration.** **One new server service** (EM's `highfive`).

**Two deploys are recommended.** The first carries ST, FD, TR, Y2 and PV as soon as those pass QA
together, so the yeti and the safety fixes go live in January. The second carries SW, EM and PC.
`fly deploy` stays the owner's step both times.

**How the deadline was weighed against the rest.** Y2 is small and has a hard date, so it is in either
slate. The five must-fix items are cheap (about 5.5 days on their own) and protect against things that
would cost the world, so they are in either slate. With eight builders, that leaves room for the look of
the season on phones (SW), one social piece (EM), the test health that makes all of this cheaper to
accept (ST), and the phone evidence before spring (PC). Fishing is the strongest fun candidate left out.
It waits one cycle for a clean `interaction.ts` and spring rain, not for lack of merit. If you would
rather have fishing than the phone test drive, swap PC for FI: FI then merges after Y2 and takes over
`interaction.ts`, and the rain question (Q5) waits.

**One owner per file.** No two briefs own the same product file. The only files several briefs touch are
the shared lists that every cycle appends to, each brief in its own block: `shared/src/protocol.ts`,
`shared/src/config.ts`, `server/src/env.ts`, `.env.example`, `server/src/services.ts` (EM's one line),
`package.json`, the suite list in `scripts/e2e-all.mjs`, and the README's tables.

| File | Owner | Others |
|---|---|---|
| `server/src/rooms/WorldRoom.ts`, `rooms/RoomContext.ts` | FD | none (TR loops `sessionIds()`; PV reads `addressOf`) |
| `server/src/rooms/emotes.ts` | EM | — |
| `server/src/auth/index.ts`, `http/clientIp.ts`, `http/addressLimits.ts`, `moderation/rateLimit.ts`, `persistence/housekeeping.ts`, `fly.toml`, `docs/DEPLOY.md`, `scripts/fly-check.mjs` | FD | — |
| `server/src/moderation/{index,moderators,text}.ts`, `shared/src/modTools.ts`, `shared/src/appearance.ts`, `shared/src/wordFilter.ts` (new), `server/src/http/admin.ts`, `server/src/gazette/*`, `server/src/persistence/index.ts`, `client/src/ui/panels/SettingsPanel.tsx`, `client/src/net/moderation.ts` | TR | — |
| `server/src/http/api.ts`, `server/src/{snowplay,gatherings,collective,interactions}/index.ts`, `scripts/{e2e-gatherings,server-integration}.mjs` | PV | — |
| `shared/src/yeti.ts`, `server/src/yeti/index.ts`, `client/src/world/{Yeti.tsx,yetiMesh.ts}`, `client/src/net/yeti.ts`, `client/src/player/interaction.ts`, `scripts/e2e-yeti.mjs`, `server/src/activities/index.ts` (one new function) | Y2 | — |
| `client/src/world/{tierTint.ts (new), snowCover.ts, seasonLook.ts, Nature.tsx, Architecture.tsx, Water.tsx}`, `client/src/build/BuildLayer.tsx` | SW | — |
| `server/src/highfive/` (new), `client/src/characters/animation.ts`, `client/src/ui/panels/PlayerCard.tsx`, the player menu's emote row, `client/src/audio/sfx.ts` | EM | — |
| `client/src/ui/PerfPrompt.tsx`, `shared/src/perfReading.ts`, `client/src/world/Snowfall.tsx`, `server/src/http/perfReadings.ts` | PC | — |
| `scripts/lib/*`, `scripts/e2e-all.mjs` (scheduler), `vitest.config.ts`, `client/src/net/debug.ts` | ST | the suite list in `e2e-all.mjs`: one line each |

**New suites and ports:** `e2e:yeti2` 2724, `e2e:frontdoor` 2725, `e2e:modtabs` 2726, `e2e:honest`
2727, `e2e:tint` 2728, `e2e:emotes` 2729, `e2e:testdrive` 2730. ST has no suite of its own (its
acceptance is the before/after measurement).

## 6. If you want less (five builders)

| Code | Trimmed to | Size |
|---|---|---|
| **Y2** | as written | S-M 2 |
| **FD-** | guest ceiling, /48, disk brake, world cap, `fly.toml` and probe (no fair-limit work) | M 2.5 |
| **TR-** | every tab, names and Reset name with redaction (no report count) | M 2.5 |
| **PV-** | the memory route and "here now" only (no moment rule) | S 1 |
| **SN** | the snow half of SW only | S-M 2 |

About **10 builder-days**. It fixes all five must-fix items and ships the yeti in time. It leaves out the
fair limits, the report notice, the moment rule, spring and rain on phones, emotes, the suite work and
the test drive. Those then lead the next cycle, beside fishing and ducks. The file ownership above still
holds: FD-, TR- and PV- own the same files and simply do less.

## 7. One ranked list

1. **Y2** the yeti, part two: deadline, small, the owner asked for it.
2. **FD** guest ceiling and disk brake (claim 1): the one way a stranger could lose the world.
3. **TR** every tab on ban and kick (claim 2): a ban that does not hold.
4. **PV** the memory route (claim 4): following someone who blocked you.
5. **TR** names through the filter, Reset name, redaction (claim 5).
6. **FD** world cap and `fly.toml` (claim 3; part unverifiable).
7. **SW** snow on phones (SN).
8. **EM** emotes and high five.
9. **FD** fair limits (claim 7).
10. **TR** report notice and per-speaker evidence (claim 6).
11. **ST** steadier suite.
12. **PV** people, not profiles, for moments (claim 8).
13. **SW** spring and rain on phones (SP).
14. **PC** test this phone.
15. **FI** fishing (next cycle's headline).
16. **DK** ducks (next cycle, after Y2).
17. **SD+** the Seed House (next cycle as SD).
18. **IC** ice.
19. **SE** weather sound (needs a listener).
20. **PH** photo mode.
21. **UM** umbrellas.
22. **WK** WebKit pass (needs Q6).

## 8. Hold for later, and what moves to the backlog

- **FI, DK, SD**: the next cycle's spring set, in that order. FI takes `interaction.ts`; DK extracts the
  creature core after Y2; SD without the winter-seedling stage.
- **IC**: next winter with SE, or a reserve after SW merges.
- **SE**: when someone will listen to the pack.
- **PH**: next cycle, with its own top-bar fit pass.
- **UM**: with the next `rooms/schema.ts` change, from March at the earliest.
- **WK**: when the owner allows WebKit in the environment (Q6).
- **Held from earlier and still held**: SG, AL, HI, KS, RP, SH; CU (currency) stays the owner's, and
  nothing here touches it.

## 9. Considered and rejected (this cycle)

- **Tag, team games, stone skipping with a best-skip board** (play seat): they need crowds, or a public
  score invites spamming.
- **A year-round yeti**: the owner's winter-only answer stands; the sleeping den is the spring answer.
- **Kites** (no wind in the model), **music jam with the tin whistle** (a noise-spam surface outdoors; the
  whistle is a curiosity, not a held item).
- **Address-linked bans**: they would ban innocent people on shared connections and store addresses
  against profiles.
- **E-mail per report**: an external service.
- **Hiding source maps and the admin path table**: the repository is public and the README documents the
  routes. Protection is the 128-bit admin token.
- **A content security policy now**: good practice, but it needs testing against the 3D workers and the
  build. Not a current exposure; a quieter cycle.
- **Removing a whole Gazette issue for one bad name**: it would remove everyone else's lines; TR redacts
  the name only.

## 10. Questions for the owner

Only the decisions that are yours. Everything else above is decided by the committee and says so. If you
say nothing, we build the recommendation.

1. **How many people at once, and Fly's connection limit.** We propose a stated island size of 100 people
   at once. Past it, newcomers see "The island is full right now. Try again in a few minutes." Nobody is
   queued, and no fake count is shown. We also propose an explicit connection limit in `fly.toml` (soft
   150, hard 200), which is right whatever Fly's unstated default turns out to be. Will you run
   `scripts/fly-check.mjs` once after the next deploy and paste the output back? It is the only way to
   check the limits, the real addresses and the backup time on Fly. *Recommended: yes to all three; raise
   the number later with one setting if the log shows refusals.* *If you say nothing:* 100 and the
   `fly.toml` block ship; the probe is not run, and those three things stay listed as not verified.
2. **New guests across the whole island.** We propose at most 600 new guest profiles an hour (120 at
   once), and no new profiles at all when the disk is 92 % full. Returning players are never refused.
   *Recommended: yes.* *If you say nothing:* built as proposed, both adjustable with one setting.
3. **Deleting guest profiles that never entered the world.** Guests created by a script, or by someone who
   left at the name screen, are never used. Deleting those with no visits after 7 days is the only way to
   reclaim the space. It changes the rule "profiles are never touched". *Recommended: build the switch,
   leave it off, and turn it on only if the disk line shows profiles growing.* *If you say nothing:* the
   switch exists and is off; nothing is deleted.
4. **Households count as one for Gazette moments.** To stop one person's three tabs being printed as "a
   snowball fight broke out", Gazette moments will need at least two different internet connections among
   the people involved. A family playing together at home would then not make the paper. Nothing else
   changes for them: they can play and be seen as usual. *Recommended: yes.* *If you say nothing:* built
   as recommended.
5. **The phone test drive and rain streaks.** (a) Do readings from "Test this phone" count towards your
   "about 20 phone readings" before rain streaks on phones? (b) May a phone whose test drive was smooth
   offer "Turn rain streaks on for this phone"? That would be a choice for that one phone; the default
   stays off. *Recommended: (a) yes; (b) yes.* *If you say nothing:* (a) they count; (b) no per-phone
   switch is built, because it relaxes your standing decision and needs your yes.
6. **WebKit in the test environment.** Installing Playwright's WebKit and its system libraries lets us run
   a first check in the engine iPhones use. It is test-only, nothing in the game changes, and it is still
   not a real iPhone. Would you also run a 10-item checklist on your own iPhone once a cycle (about 5
   minutes)? *Recommended: yes to the install; the checklist if you have an iPhone at hand.* *If you say
   nothing:* nothing is installed and WebKit stays unverified.
7. **Deploying and a real-device check** stay yours (`fly deploy`), ideally in two deploys (section 5).
   After each: on your Pixel, the yeti's cocoa and dance, snow on trees and roofs at cover 0.6, a high
   five between two phones.

Nothing in this cycle costs money, adds an external service or a currency, or removes anything players
have. Holiday pieces stay until their owners take them down, and nothing reminds anyone to.
