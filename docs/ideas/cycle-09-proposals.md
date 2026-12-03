# Cycle 09 — Ideas committee proposals

Date: 2026-12-03. Read-only pass on the winter tree (`b9debe0`, "Winter cycle decisions: holiday pieces
stay after the period, owners remove them"). Nothing was built, tested or launched. **Cycle 08 (QL, MO,
PR, GA, AR, JB, the reconnect-resync fix and the flaky-test fixes) is being built while this is
written and is not in the tree we read.** This file treats those briefs as done, as described in
`cycle-08-proposals.md`. Where a candidate depends on one of them, it says so. If cycle 08 lands
differently, those candidates must be re-checked before vetting.

Sources:
- `README.md` (Weather and seasons, Winter lights, Snow, Lights/holiday pieces/snowmen, Moderation and
  admin, Future features, Not verified / known limitations);
- `docs/ARCHITECTURE.md`, `docs/DEPLOY.md` (backups, known limits), `fly.toml` (one `shared-cpu-1x`
  machine, 1 GB memory, 1 GB volume);
- `docs/ideas/` (all cycles; most weight on `cycle-08-proposals.md`, `cycle-08w-decisions.md` including
  the owner amendments, and `backlog.md`);
- screenshots: `docs/screenshots/festive-build/cottage-tree-snowmen-day-desktop.jpg` (wildflowers and
  flowering planters stand in the snow next to snowmen), the `winterlights/` set;
- code read to size the work:
  - shared: `shared/src/weather.ts` (season, festive period, deterministic weather, `snowCoverAt`,
    `seasonalGate`), `shared/src/config.ts` (`CONFIG.weather`: spring already has 30 % rain fronts,
    `rainEnabled: false`), `shared/src/protocol.ts` (`WeatherPayload`, `WelcomePayload`,
    `HealthResponse.version`, `BuildRemovePayload` = one id), `shared/src/building/catalog.ts` (the five
    winter kinds appended after `ladder`; `planter` uses the `FLOWERS` variants), `shared/src/memory.ts`
    (world event kinds);
  - server: `server/src/weather/index.ts`, `server/src/building/index.ts` (`setSeasonal`, `meltSnowmen`,
    `remove`, `adminRemove`), `server/src/rooms/emotes.ts`, `server/src/letters/index.ts`,
    `server/src/gazette/{index,templates}.ts`, `server/src/persistence/migrations.ts` (1-7; nothing ever
    deletes old `world_events` or `sessions` rows), `server/src/env.ts` (`version` is the npm package
    version, `0.1.0`, the same on every deploy);
  - client: `client/src/world/{Snowfall.tsx, snowCover.ts, Nature.tsx, env.ts}`,
    `client/src/ui/Hud.tsx` (`ConnectionPill`), `client/src/player/interaction.ts` ("Say hi" already
    exists), `client/src/game/WorldOverlay.tsx` (name tags), `client/vite.config.ts` (no build id is
    compiled in).

Format as in cycles 06-08: sizes are for one builder, **S ≤ 1.5 builder-days, M 2-4, L 5+**. Each
candidate gets at most one browser suite of ≤ 5 checks (desktop + Pixel 7 touch, `launchBrowser`), on
the next free port after cycle 08's suites. Every candidate keeps the binding rules: server authority,
validated and moderated player text, authentication and rate limits on anything new, no secrets in the
client, no simulated players or activity, one machine and one process, desktop and phone, and on the
phone and safe graphics tiers no new shader program, no real-time light and nothing new in the first
frame.

## Where we are

**Live and working.** The winter release is deployed and the owner reports it working on a Pixel 10
Pro XL: the server decides the weather, snow falls and lies, the Town Square has its holiday tree and
lights (1 December to 6 January, UTC), and players can build string lights, a wreath, a holiday tree, a
wall lantern and snowmen. Phones get their own graphics tiers.

**Being built now (cycle 08, not in this tree).** Leftover phone fixes (QL), moderation from inside
the game for the owner's account (MO), opt-in anonymous phone performance readings kept on the game's
own disk (PR), gatherings people can post and say "I'll come" to (GA), a warmer arrival on phones (AR),
a jump button on phones (JB), the reconnect resync fix and the flaky-test fixes. We assume all of it
ships before cycle 09 starts. **None of it has been seen by this committee.**

**What changes in the calendar.** Cycle 09 probably ships in late December or January. On 7 January
at 00:00 UTC the Town Square decorations go away on their own. Holiday pieces that players built stay
until their owners take them down (owner decision, 3 December), and no new ones can be placed. Snow
keeps falling until the end of February (40 % of winter weather fronts). Spring starts on 1 March by
the server's calendar, and the weather model already gives spring 30 % rain fronts, but rain is
switched off and nothing draws it. The owner asked for exactly that: "in the spring, we should see more
rain showers". Rain was held back until phone readings (PR) exist.

**Things we noticed in the tree.**
- **Flowers in the snow.** Wildflowers, meadow drifts and players' planters are in full bloom on snowy
  ground (`festive-build/cottage-tree-snowmen-day-desktop.jpg`). The world has a season, but the land
  does not show it except for snow.
- **Nothing is ever pruned.** No code deletes old `world_events` or expired `sessions` rows. The world
  lives in PGlite on a 1 GB volume. **How full that volume is has never been measured.**
- **Old tabs after a deploy.** A deploy restarts the server. Open tabs reconnect with the old client
  bundle. The server cannot tell (`version` is `0.1.0` on every deploy). Since cycle 08w, kinds and
  messages are appended so old tabs mostly skip what they do not know, but they keep running old code
  until the player happens to reload.
- **"Say hi"** already exists (stand near someone, press E or tap the prompt).

**Unverified, and still so after cycle 08.**
- Real-phone frame rate except the owner's own impressions. PR collects readings, but nobody has read
  any yet. **This committee cannot see them** (they need the admin token).
- WebKit / iPhone: never seen.
- Real Postgres / Supabase: never run.
- Disk use, memory use under real players, visitor numbers: never measured. AR's "visited today"
  number will be the first.
- Whether gatherings (GA) actually bring people together: unknown until real players use them.

**What we do not have.** No player feedback beyond the owner's, no retention data. Nothing below claims
otherwise.

## Candidates

| Code | Name | Area | Size (builder-days) | Needs owner |
|---|---|---|---|---|
| **TD** | Taking down the holiday pieces | after the holidays / building | S (1-1.5) | no |
| **TW** | The thaw: the land follows the seasons | seasonal / world | S-M (2) | no |
| **RA** | Spring showers: rain, stage 1 | seasonal / weather | M (3) | **yes: rain on phones** |
| **SF** | Snowball fights (both players opt in) | social, needs real people | M (3) | **yes: veto welcome** |
| **VR** | "A new version is ready": reload after a deploy | maintenance | S (1) | no |
| **DW** | Disk watch, tidy-up and a world backup download | maintenance / live safety | S-M (2) | **yes: off-machine copies** |
| **SG** | Garden pieces for spring (flower bed, window box, bird feeder) | building depth / seasonal | M (3) | no |
| **AL** | The island almanac: a weather record and real weather lines in the Gazette | seasonal / world memory | S-M (2) | no |
| **HI** | Hello, newcomer: a "new today" leaf on name tags | first-time visitors / social | S-M (2) | no |
| **KS** | Keepsakes from gatherings: "I was there" | social, needs real people | S-M (2) | no |

Held from cycle 08 and still held (not re-proposed here, see "Hold for later"): **SH** shop hours and
shops on the map, **RP** repaint a placed piece, **SD** House 4 as the Seed House, **CU** currency.

---

### TD. Taking down the holiday pieces

**Pitch.** It's 8 January. I log in and a quiet note says: "Your wreath and holiday tree are still up.
The holidays are over; take them down?" with **Take down** and **Keep them**. Take down removes all my
wreaths and holiday trees in one go, after one confirmation. Keep them closes the note for good. In the
build tool's remove mode there is also a **Take down my holiday pieces (3)** button, all year round, so
I can do it later. Nothing ever comes down without me.

**Why now.** The owner ruled on 3 December that placed holiday pieces stay after 6 January and
owners take them down. Today the only way is to find each piece and remove it one by one with the
remove tool. Some will be inside houses and on upper storeys. A reminder and a one-tap removal make the
owner's rule easy to follow, without the world removing anyone's work. Cycle 09 ships close to 6
January, so this is the one candidate with a date on it.

**How it works.**
- **Server** (`server/src/building/index.ts`): a new `takeDownSeasonal(ctx, sessionId)`.
  - It lists the caller's own pieces whose kind has `seasonal: 'festive'` (wreath, holiday tree).
  - It removes them through the same path as `remove`, piece by piece, so the support rules still
    apply. A piece that holds something else up (a holiday tree with something resting on it) is
    skipped and reported back as "1 piece holds something up; remove that first".
  - One `buildRemoved` broadcast, `by: 'owner'`.
  - The `build` rate limit is charged once per call. A cap of 40 pieces per call.
  - Helpers' pieces follow the existing ownership rule: I take down what I placed, never a host's
    or a helper's piece.
- **Shared** (`protocol.ts`, appended): `C2S.buildTakeDownSeasonal {reqId}` and its result
  `{removed, skipped}`. A count of my own festive pieces is added to an existing per-player payload,
  or answered on request (`C2S.buildSeasonalCount`), so the client knows whether to show the note.
- **Client:**
  - the note through the existing toast queue (`client/src/ui/toasts.ts`), shown at most once per
    profile, only when the festive period is over and I own at least one festive piece, never in
    the first 20 s after joining, and after AR's arrival card if that is showing;
  - "Keep them" stored in `client/src/ui/localState.ts`, plus a server-side flag in `world_kv`
    (`takedown:dismissed:<profileId>`) so it does not reappear on another device;
  - the button in the remove-tool panel (`client/src/build/BuildUi.tsx`, `actions.ts`).
- **Storage:** `world_kv` only. **No migration.**

**Abuse and honesty.** Owner-only by construction: the server lists the caller's own pieces and
nothing else. No text. A forged call can only remove your own pieces. No message is sent in another
player's name, and nothing is announced.

**Phone cost.** None in the world: one toast and one button.

**Size.** S, about 1-1.5 builder-days.

**Risks.**
- **A piece removed that the owner wanted.** One confirmation, which says how many pieces will come
  down. There is no undo, as with any removal.
- **Inside other people's homes.** A helper's wreath on a host's wall belongs to the helper. The
  host cannot take it down, which is exactly the existing remove rule; the host's moderator route
  (MO) or the admin route remains for abuse.

**Dependencies.** None on cycle 08. If AR's arrival card is in, the note waits until the card is gone.

**Suite** (`e2e:takedown`, ≤ 5 checks; server `FESTIVE_FORCE` switched through the existing admin
weather override):
1. A (desktop) places a wreath and a holiday tree while festive; admin `{festive:false}`; A rejoins and
   sees the note once.
2. "Take down" removes both for A and for B (Pixel 7) within 5 s; A's string lights and walls stay.
3. B owns a holiday tree with a crate on it: take down reports one skipped piece, and nothing else of
   B's is touched.
4. A forged `buildTakeDownSeasonal` from C removes nothing of A's or B's.
5. "Keep them" on the phone: the note does not return after a reload; zero console errors.

**Needs owner.** No. It implements the owner's own ruling.

---

### TW. The thaw: the land follows the seasons

**Pitch.** After the lights come down, the island changes slowly with the real calendar:
- **Deep winter (to mid-February):** the wildflowers are gone, grass tufts are straw-coloured,
  deciduous trees look bare-ish (a cold, darker canopy tint), evergreens unchanged.
- **Late winter (from about 15 February):** snowdrops appear in clumps under the trees in the woods.
- **Early spring (March):** crocuses and daffodils come up along the paths and in the meadow, and
  the grass greens up week by week.
- **Spring (April-May):** a few fruit trees near the houses and the meadow blossom white and pink;
  the wildflowers return.
- **Summer:** as today. **Autumn (September-November):** canopies turn gold and rust.

Everyone sees the same thing on the same day, because the date comes from the server.

**Why now.** Snow already shows winter, but the flowers in the snow (see the screenshot listed in
Sources) give it away. After 6 January the Town Square loses its lights, and the island should not
simply go back to "summer with snow". The owner asked for seasons directly. This is the cheapest way to
make the season visible every day, including on phones, with no new shader and no new draw call.

**How it works.**
- **Shared** (`shared/src/weather.ts`, append): `seasonPhaseAt(ms)` returns a small set of phases
  (`deep_winter`, `late_winter`, `early_spring`, `spring`, `summer`, `autumn`) by UTC date, plus a
  0..1 progress inside the phase. Pure, unit tested at every boundary.
- **Server** (`server/src/weather/index.ts`): the weather payload gains an optional `phase` field
  (allowed by the cycle 08w interface rule: new optional fields only). `SEASON_FORCE` maps to the
  middle phase of that season, and a new `SEASON_PHASE_FORCE` env and admin field force a phase for
  tests and screenshots. Old clients ignore the field.
- **Client:**
  - `client/src/world/Nature.tsx`: canopy and ground-cover instance colours are recomputed when the
    phase changes (once per phase step, not per frame; one instance-colour upload per mesh).
    Wildflowers out of season are hidden by a zero-scale instance matrix (one upload), not by
    removing instances, so instance order and ids never change.
  - Snowdrops, crocuses and blossom are extra instances in the **existing** flower and canopy
    templates (their positions seeded from the existing nature seed, render-only, never solid).
  - The Cove Meadow drifts (`MeadowDecor.tsx`) follow the same phase.
  - Grass greening: the `snowCover.ts` vertex-colour scheduler gains a "season tint" input next to
    snow cover. It runs on the CPU, at most once per 2 s, only when the quantised value changes.
- Nothing in `shared/src/world/*`, collision, navigation or the movement fixtures changes.

**Abuse and honesty.** No player input, no text, server time only.

**Phone cost.** Zero new programs, zero new draw calls, nothing in the first frame (the phase is
applied after the first weather payload arrives, as snow cover is today). Triangles: blossom and bulb
instances capped at +3,000 on `high`, +1,500 on `phone`, +0 on `safe` (safe only gets the colour
changes).

**Size.** S-M, about 2 builder-days, most of it on looks and screenshots.

**Risks.**
- **Looking dead in deep winter.** A bare island in January can look sad. The brief keeps evergreens,
  bushes and the meadow grasses, tints rather than strips canopies, and the review screenshots must
  include a no-snow January day.
- **Northern-hemisphere calendar for everyone.** Already the ruling for seasons (cycle 08w R6).

**Dependencies.** None on cycle 08. Shares `snowCover.ts` and the weather payload with RA (see the
shared-file table).

**Suite** (`e2e:seasons`, server with `SEASON_PHASE_FORCE` through the admin weather override):
1. Desktop at `deep_winter`: wildflower instances hidden, `snapshot().seasonLook.phase` equals the
   server's.
2. Admin → `early_spring`: both clients switch within 15 s; `info().programs` and frame calls
   unchanged.
3. Pixel 7 (`phone` tier): blossom instance count ≤ the phone cap at `spring`; no context loss.
4. Safe tier: colours change, no extra instances.
5. A keyboard walk across the meadow at `spring` ends at the same server position as at `summer`; zero
   console errors.

**Needs owner.** No (the look can be vetoed at no cost).

---

### RA. Spring showers: rain, stage 1

**Pitch.** From 1 March, about a third of the weather fronts bring rain, usually as showers: rain for
half an hour, a dry spell, rain again. Thin streaks of rain fall around wherever I'm looking, the sky
goes grey, the ground and paths darken and look wet, and a soft rain sound plays (quieter indoors). When
it stops, the ground dries over an hour or two. Settings → Display "Falling snow" becomes "Falling snow
and rain". In summer and autumn, rain is rarer, as the model already says.

**Why now.** The owner asked for it ("in the spring, we should see more rain showers") and it was held
for phone readings. PR is in cycle 08, so by the time this is built there should be at least a few
readings. Spring starts on 1 March, so rain built in January has time to settle before it falls for
real. The model, the protocol and the env switches already allow rain; only a flag and a renderer are
missing (cycle 08w R10).

**How it works.**
- **Shared:**
  - `CONFIG.weather.rainEnabled: true`.
  - **Showers:** inside a rain front, each 30-minute slot is dry (sent as `overcast`) with a fixed
    chance (proposed 35 %), from the same seeded hash. This changes spring, summer and autumn
    weather only; **winter weather is byte-identical** (winter has no rain fronts), and a unit test
    pins that.
  - `wetnessAt(ms, params)` (append, pure): replays recent slots like `snowCoverAt`, wets in rain,
    dries in about 90 minutes.
- **Server** (`server/src/weather/index.ts`): the payload gains an optional `wetness` field; `rain`
  is accepted by `WEATHER_FORCE` and the admin override. A new `RAIN_ENABLED` env (default on) is
  the operator's off switch. The existing `WEATHER_PHONE_PARTICLES=0` also stops rain particles on
  phones.
- **Client:**
  - **Rain falls in the existing snowfall layer** (`client/src/world/Snowfall.tsx`): the same single
    `Points` draw call and the same `ShaderMaterial`, with a `uRain` uniform that turns flakes into
    fast, thin streaks. **It is still one program**, created lazily under exactly the same gate as
    snow (never in the first frame; phones only after 8 s and with no GPU trouble pending; never on
    `safe`). Caps as snow: 2,400 / 600 / 0.
  - Wet ground through the CPU vertex-colour path in `snowCover.ts` (darker, slightly bluer, paths
    and plaza most). No shader change on any tier.
  - Sky and fog: a `rain` case in `applyWeather` (`client/src/world/env.ts`), CPU only.
  - Sound: a synthesized rain bed in `client/src/audio/` (filtered noise, existing buses and volume
    settings), muffled indoors with the existing interior logic.
- Rain is visual and audible only: movement, collision, building, snowmen and jumping never read it.

**Abuse and honesty.** No player input. Same weather for everyone, decided by the server.

**Phone cost.** The same budget as snowfall: +1 draw call, at most 600 particles, **no new program
beyond the snowfall program that already exists** (its source changes once in this release, so phones
compile the new version once, lazily, after 8 s). Wet ground: 0 calls, 0 programs, one colour-buffer
upload per 2 s at most.

**The phone-readings gate (binding on the brief).** Before rain may fall on phones:
- the owner (or the builder, given the summary by the owner) reads PR's medians for phones **with
  snow falling** against **without**;
- if snowfall costs a phone more than an agreed amount (proposed: a median drop of more than 15 % in
  frame rate, or any context loss reported with snow), rain ships with phone particles **off by
  default** (the sky, the wet ground and the sound still change on phones).

This is owner question 1.

**Size.** M, about 3 builder-days (shader mode 0.5, model and wetness 1, sound 0.5, tests and
screenshots 1).

**Risks.**
- **Changing the snowfall shader** that works today on the owner's Pixel. Mitigated: the program
  stays one program, and the snow path must look identical. A screenshot comparison of snow before and
  after is part of acceptance, and the owner's real-device check is asked for after deploy.
- **Rain is gloomy** if it lasts. Showers break it up; rain fronts stay at the model's 30 % in spring.
- **Weather tests** for spring, summer and autumn change on purpose (showers). The winter
  determinism test must not change.

**Dependencies.** **PR** (cycle 08) for the gate above. Shares `snowCover.ts` and the weather payload
with TW. Merges after TW.

**Suite** (`e2e:rain`, server `WEATHER_FORCE=rain:0.8`, `SEASON_FORCE=spring`):
1. Desktop: rain streaks visible, count ≤ 2,400, frame calls within +1 of clear, `programs` unchanged
   from the snow run.
2. Pixel 7: nothing before 8 s, then ≤ 600 particles; with `WEATHER_PHONE_PARTICLES=0` none, while the
   wet ground still applies.
3. Admin → `clear`: particles hidden after the ramp, `wetness` falls and the ground dries.
4. Admin → `snow` then `rain`: no recompile (`programs` constant after the first precipitation).
5. A 12 m walk in rain ends at the same server position as in clear weather; zero console errors.

**Needs owner.** Yes: owner question 1 (rain particles on phones, after the readings).

---

### SF. Snowball fights (both players opt in)

**Pitch.** It's snowed overnight and there's snow on the ground. In Settings, or from the little
snowflake button that appears in the HUD while snow lies, I switch **Snow play** on. A small snowflake
shows next to my name, so others can see I'm playing. When I tap another player who has Snow play on
(within about 12 m, outdoors), **Throw a snowball** is one of the choices. On desktop, F throws at the
nearest such player in front of me. The snowball arcs over and bursts in a white puff on them with a
soft "pff". There are no points, no health and no winner. If three or more people have a proper snowball
fight, the Gazette might say "A snowball fight broke out in the Town Square: 5 people". It only says so
when it happened.

**Why now.** Snow lies on the ground for much of January and February, and snowmen are the only thing
to do with it. This is a light, funny thing that **only works with real people**, which is the honest
kind of social feature this world needs: nothing in it can be faked or done alone. It pairs naturally
with gatherings (GA): "Snowball fight at the meadow, Saturday 3 pm".

**How it works.**
- **Server:** a new small module `server/src/snowplay/index.ts`, registered through the service hooks
  (the MN/GA pattern; `WorldRoom.ts` routing not edited).
  - `C2S.snowPlay {on}` sets a per-session flag. The client re-sends it on join from its stored
    setting; nothing is stored on the server.
  - `C2S.snowball {target}` is checked in this order:
    1. the weather gate (`snowOnGround`, the snowman threshold);
    2. both players have Snow play on;
    3. same room instance, both outdoors and on the ground storey;
    4. distance ≤ 12 m by **server** positions;
    5. no block either way;
    6. the thrower is not banned or chat-muted (a mute also stops throwing);
    7. rate limits: 1 per 1.5 s, 20 per minute, and at most 6 per minute at the same target.
  - On success the server broadcasts `S2C.snowball {from, to, at}` to the room. **The hit is
    decided by the server at the throw** (no dodging physics, nothing for a modified client to
    cheat).
  - Gazette: a `snowball_fight` world event is recorded when, within 10 minutes at one location, at
    least 3 distinct players threw and at least 3 distinct pairs hit each other. At most one per
    location per hour, counted from real throws. A new template in
    `server/src/gazette/templates.ts`.
- **Shared:** `protocol.ts` and `config.ts` appends (`CONFIG.snowplay`); `memory.ts` appends the event
  kind.
- **Client:**
  - a new `client/src/world/Snowballs.tsx`: one `InstancedMesh` (at most 16 snowballs and puffs) with
    an **existing** material, created at the first `S2C.snowball`, never in the first frame;
  - the snowflake mark on name tags (`client/src/game/WorldOverlay.tsx`);
  - the throw choice on the player card (`client/src/ui/panels/PlayerCard.tsx`);
  - the F key in `client/src/player/input.ts`;
  - the Snow play switch (`SettingsPanel.tsx`, `settingsStore.ts`);
  - a "pff" sound from the existing synth.
- **Storage:** none. **No migration.**

**Abuse and honesty.**
- **Harassment** (pelting someone who doesn't want it): both players must have switched Snow play on
  themselves. It is off by default. Switching it off works at once on the server. Blocking someone
  stops it both ways. A per-target rate cap applies. MO's mute also stops throwing.
- **Revealing a preference:** the snowflake only shows that someone opted in to snow play.
- **No scores or leaderboards,** so there is nothing to farm.
- The Gazette line comes only from server-counted throws between distinct real profiles.

**Phone cost.** +1 draw call only while snowballs fly; zero new programs (existing material); nothing
in the first frame; the tag mark is DOM, in the existing overlay.

**Size.** M, about 3 builder-days.

**Risks.**
- **Discovery:** with opt-in off by default, few people may find it. The HUD snowflake button appears
  only while snow lies, and the first time someone throws near you, one gentle note says "Someone's
  playing in the snow — join in?" (once per profile).
- **Thumb crowding** of the HUD snowflake button on a 390 px phone: placement checked with
  `elementFromPoint` against JB's jump button, the action button and the camera buttons.
- **Only useful while snow lies:** in a mild February it does nothing. That is the season, and the
  code stays dormant until next winter.

**Dependencies.** `PlayerCard.tsx` is also edited by QL and MO in cycle 08 (merged by then). JB's
jump button position must be known for the HUD placement. Works without GA, but is better with it.

**Suite** (`e2e:snowplay`, server `WEATHER_FORCE_COVER=0.6`):
1. A (desktop) and B (Pixel 7) both opt in: A throws at B by player card, both see the arc and the
   puff.
2. B switches Snow play off: A's next throw is refused by the server (a forged message too).
3. A blocks C: C's throws at A are refused; rate limits refuse the 7th throw at one target within a
   minute.
4. Cover 0 (admin): every throw refused; the HUD button is gone.
5. Phone: no snowball mesh before the first throw, ≤ +1 call while flying; zero console errors.

**Needs owner.** A veto is welcome (owner question 3): it is the first thing in the game that one
player does *to* another, even in fun.

---

### VR. "A new version is ready": reload after a deploy

**Pitch.** The owner deploys. My tab reconnects after a few seconds, as now, and a small pill says
"Elsewhere was updated · **Reload**". If I'm in the middle of something (a panel open, typing, in build
mode), it waits until I'm done; it never reloads by itself while I'm playing. If the new server can no
longer talk to my old tab (a protocol change it cannot skip), it says so and offers only Reload,
instead of failing in odd ways.

**Why now.** The game is live and updated every cycle, and each update is a deploy with players on.
Since cycle 08w the wire uses appended kinds and messages, so an old tab mostly survives, but it keeps
the old code: no new pieces in its palette, none of cycle 08's features, old bugs, until the player
happens to reload. Cycle 08 and 09 together add many new messages. Shipping this early makes every
later deploy cleaner.

**How it works.**
- **Build:** `client/vite.config.ts` defines `__BUILD_ID__` (the short git commit, or a hash of the
  bundle if git is not available in the Docker build; the brief must check which one the Dockerfile
  allows).
- **Server:** reads the same id at boot from the built client (`client/dist`) or an env set at build
  time, and appends `buildId` and a `minClientProtocol` number to `WelcomePayload` (optional fields)
  and to `/api/health`.
- **Client:**
  - `client/src/net/connection.ts` compares the ids on every welcome;
  - a new `UpdatePill` next to `ConnectionPill` in `client/src/ui/Hud.tsx`;
  - a hard-stop screen (the existing `ErrorScreen.tsx` pattern) when the client's protocol number is
    below `minClientProtocol`.
- The pill is shown after a reconnect only, never on a first load.

**Abuse and honesty.** The build id is not a secret (it is in the page's own script names already).
Nothing new is accepted from clients.

**Phone cost.** None (DOM only).

**Size.** S, about 1 builder-day.

**Risks.**
- **Reload loops** if the server's id and the bundle disagree (for example a stale CDN or service
  worker). There is no service worker today. The pill offers reload once per id and never reloads
  automatically.
- **It only helps from the deploy after it ships:** tabs opened before VR cannot know. Hence "merge
  first".

**Dependencies.** Edits `Hud.tsx`, which AR (cycle 08) also edits; that is merged by then.

**Suite** (`e2e:update`):
1. A and B join; server restarted with a different `BUILD_ID` env: both show the pill after
   reconnecting.
2. With the build panel open on B, the pill waits until it is closed.
3. Reload → the pill is gone and the ids match.
4. A restart with a raised `minClientProtocol`: the old client shows the "please reload" screen and
   sends nothing else.
5. No pill on a first load or on a reconnect to the same build; zero console errors.

**Needs owner.** No.

---

### DW. Disk watch, tidy-up and a world backup download

**Pitch (for the owner).** In the admin tools, `GET /api/admin/disk` answers in one line: "Volume 1.0 GB,
212 MB used (21 %). Database 168 MB. Largest tables: world_events 1.2 M rows, sessions 40 k…". The
server log warns once a day if the volume passes 70 %, and again at 85 %. A switch lets old trivia
(the lowest-importance world events, older than N days) and long-expired sessions be cleared nightly,
off until the owner turns it on. And `GET /api/admin/backup` downloads a consistent copy of the whole
world to my computer.

**Why now.** The world lives on one 1 GB volume and **nothing in the code ever deletes old event or
session rows**. Nobody knows how full it is. A full disk on a PGlite database is the kind of failure
that loses a world. Fly's daily snapshots exist (`DEPLOY.md`), but they live with the same provider and
the same volume. The owner has no easy way to see the danger coming, or to keep a copy.

**How it works.**
- **Server:**
  - `server/src/http/admin.ts`: two routes, both `ADMIN_TOKEN` only, rate-limited.
    - `GET /api/admin/disk`: `fs.statfs` on `DATA_DIR`, the PGlite directory size, row counts and the
      oldest row per table.
    - `GET /api/admin/backup`: PGlite's data-directory dump (the brief checks that the installed
      `@electric-sql/pglite` 0.6 offers it), streamed as a compressed file. It refuses if a backup is
      already running or if free memory is too low, and logs who and when.
  - A new `server/src/persistence/housekeeping.ts`:
    - the daily size check and its log line;
    - `PRUNE_TRIVIA_DAYS` (default **off**): deletes `world_events` with significance 0 older than
      N days, in small batches at a quiet hour. The Gazette and World Memory only ever read the
      events that are kept, and anything with significance ≥ 1 is never pruned.
    - expired `sessions` rows past their expiry plus a margin;
    - PR's ring and GA's expired gatherings already cap themselves (to be confirmed against cycle 08's
      code).
  - `server/src/env.ts`: `PRUNE_TRIVIA_DAYS`, `DISK_WARN_PCT`.
- **Docs:** `DEPLOY.md` "After it is live": how to read the disk line, how to download a backup, how to
  extend the volume (`fly volumes extend`, which costs money: the owner's step).
- **Storage:** no schema change. **No migration.** Possibly one new index if pruning by `ts` needs it.
  If an index is needed it is a migration (#8), and the brief must say so before building. The
  committee expects the existing `world_events` indexes to suffice and asks for that to be checked
  first.

**Abuse and honesty.** Admin-token only, like every admin route. A backup contains every profile and
letter, so it is the most sensitive thing the server can hand out: rate limit 1 per 10 minutes, logged,
never linked from the client. Pruning removes only trivia nobody reads, and only when the owner switches
it on.

**Phone cost.** None.

**Size.** S-M, about 2 builder-days.

**Risks.**
- **A dump on a 1 GB machine:** memory pressure while players are on. The route checks free memory
  and streams; acceptance measures RSS during a dump of a seeded 200 MB world.
- **Deleting the wrong rows:** pruning is off by default, dry-run first (the route reports what would
  go), and covered by tests on significance and age.

**Dependencies.** None. Reads PR's and GA's storage to report their sizes.

**Suite.** Server and unit tests carry most of it. Browser checks are not useful here; one
`e2e-ui`-style check that the admin routes refuse without the token is enough. The real test is a
restore: download a backup from a seeded server, start a fresh server on it, and see the same pieces,
homes and letters (scripted, in the brief's acceptance).

**Needs owner.** Yes: owner question 2 (whether copies should ever leave the machine and the
owner's own computer; extending the volume costs money).

---

### SG. Garden pieces for spring (flower bed, window box, bird feeder)

**Pitch.** In March the Garden palette has three new pieces:
- a **flower bed** (1 × 2 m) that is bare soil in deep winter, shows snowdrops in late winter, tulips
  and daffodils in spring, summer flowers in summer and asters in autumn;
- a **window box** that hangs under a window, with the same seasons;
- a **bird feeder** on a post. Small birds visit it now and then in the existing ambient-life way;
  they are clearly part of the world, never players.

My existing planters also "rest" in winter (green leaves, no blooms) and flower again in spring, so no
one's garden is in bloom in the snow.

**Why now.** It deepens building in the direction the season is going. Holiday pieces stop being
placeable on 6 January, and there is nothing new to build for spring. It also fixes the planters in
the snow, the same mismatch TW fixes for the wild land.

**How it works.**
- **Shared:** three kinds appended after `snowman` in `catalog.ts`, so the existing kinds keep their
  wire indices. The prefix pin from cycle 08w is extended to the first 62 kinds. The window box gets a
  new mount band under window sills (window walls only, by the existing door/window rule). No
  `seasonal` placement gate: these are placeable all year, and only their look follows the season.
- **Client:**
  - meshes in `client/src/build/seasonalMeshes.ts` (or a sibling file) by phase from TW's
    `seasonPhaseAt`;
  - the planter's mesh picks a resting look in winter phases;
  - a phase change re-groups those pieces' instances once (`BuildLayer.tsx` already rebuilds groups
    on piece changes);
  - birds at feeders reuse `client/src/world/Life.tsx`'s existing birds if they fit, else are cut.
- **Server:** nothing new beyond the catalog (placement rules, caps, rate limits as every piece).
- **Storage:** none. **No migration.**

**Abuse and honesty.** No text. All existing placement rules. Birds are world life, never counted or
presented as players.

**Phone cost.** New kinds get build groups as every kind does (the cycle 08w ruling: each kind/style
is its own group). Budget: ≤ +6 draw calls in a staged garden scene on every tier, zero new programs,
per-piece triangle caps (flower bed ≤ 600, window box ≤ 400, feeder ≤ 300). Built pieces may appear in
the first frame like any built piece (existing ruling).

**Size.** M, about 3 builder-days.

**Risks.**
- **Changing how existing planters look** in winter. It is appearance only and comes back in
  spring, but some players may notice. Flagged in the README and easy to drop from the brief.
- **Kind order** (the live wire): append only, extend the pin, as cycle 08w did.

**Dependencies.** TW (the phase function). Merges after TW.

**Suite** (`e2e:spring-garden`): place each piece by the real UI on desktop and phone; the window box
refused on a plain wall; phase forced from `deep_winter` to `spring` changes the meshes with
`programs` unchanged; the planter rests in winter; zero console errors.

**Needs owner.** No.

---

### AL. The island almanac: a weather record and real weather lines in the Gazette

**Pitch.** At the Town Hall archive, a new **Almanac** page shows the last fortnight: each day's
weather in small icons, hours of snow (and, from spring, rain), the first snow of the winter, and how
many snowmen residents built (a count, with no names). The Gazette gets an occasional weather line:
"First snow of the winter fell on Tuesday." or "It snowed for 11 hours this week, and 9 residents built
14 snowmen."

**Why now.** Cycle 08w left weather out of the Gazette and World Memory (R26: "can come later from real
data"). The data is free: the weather is a pure function of time, so the past can be recomputed without
storing anything. It makes the season a shared story, not just a backdrop.

**How it works.**
- **Server:**
  - a new `server/src/weather/almanac.ts` recomputes days from `weatherAt` and `snowCoverAt`.
  - **Honesty about overrides:** the weather service writes each admin or env override's start and
    end to `world_kv` (`weather:overrides`, capped). The almanac marks those hours as "set by the
    island's keeper" or leaves them out, so a forced snow for a screenshot is never reported as
    weather.
  - Snowman counts from a new `snowman_built` world event (significance 0) recorded in
    `building.place`.
  - Gazette templates `first_snow` and `weather_week`, fed only from those numbers.
- **Shared:** `memory.ts` event kinds, `protocol.ts` (`GET /api/almanac`, session required, the `rest`
  rate limit).
- **Client:** an Almanac tab in the archive part of `GazettePanel.tsx`.
- **Storage:** `world_kv` and `world_events` only. **No migration.**

**Abuse and honesty.** Aggregates only, no names in the almanac. The override log prevents operator
weather from being told as real weather.

**Phone cost.** None in the world (a panel).

**Size.** S-M, about 2 builder-days.

**Risks.** `GazettePanel.tsx` was GA's in cycle 08 (merged by then). Overrides before AL ships are
not logged; the almanac starts its record on the day it ships and says so.

**Dependencies.** None strictly. Better after RA (rain days).

**Suite** (`e2e:almanac`): the almanac lists the server's computed days; a forced snow appears marked
as set; the Gazette compile (admin) produces `first_snow` only when a real first snow is in range;
phone layout fits 390 px; zero console errors.

**Needs owner.** No.

---

### HI. Hello, newcomer: a "new today" leaf on name tags

**Pitch.** On my first day, a small green leaf sits next to my name. Players who have been here a while
see it, and their "Say hi" prompt reads "Say hi — new today". On AR's arrival card I can switch the leaf
off ("Don't show that I'm new"). After 24 hours it goes away.

**Why now.** AR (cycle 08) greets newcomers with real numbers, but the people actually present cannot
tell who is new. Regulars who would happily say hello don't know to. This turns real people into the
welcome, which is the only honest kind.

**How it works.**
- **Server:** the room's join hook sends `S2C.newcomers {sessionIds}` to each joining session and
  updates the room on joins and leaves (the service-hook pattern; no `WorldState` schema change).
  - A newcomer is a profile younger than 24 hours that has not opted out.
  - Profile age comes from `profiles.created_at`.
  - The opt-out is `world_kv` `newcomer:hide:<id>`.
- **Client:**
  - the leaf in `client/src/game/WorldOverlay.tsx`;
  - the prompt label in `client/src/player/interaction.ts`;
  - the switch on AR's card.

**Abuse and honesty.**
- **Marking newcomers can make them targets.** Mitigated by the opt-out, the 24-hour limit, MO's
  in-game tools and the existing block and report flows.
- The leaf is shown only to players in the same room, never on the map or in any list.

**Phone cost.** DOM in the existing overlay; none in the world.

**Size.** S-M, about 2 builder-days.

**Risks.** A guest who clears browser data looks new again; that is honest (it is a new profile).
Several guest tabs show several leaves, as AR's counts already accept.

**Dependencies.** **AR** (the card switch), **MO** (moderation in place before marking newcomers).

**Suite:** a new profile shows the leaf to an older profile and not to itself; opt-out hides it at once;
it is gone after a forced age of 24 h; phone overlay placement; zero console errors.

**Needs owner.** No.

---

### KS. Keepsakes from gatherings: "I was there"

**Pitch.** I went to "Piano night" at the Café. The next time I open **Things**, there's a postcard:
"Piano night · Café · 12 January · 6 people came". The Town Hall gets a **Past gatherings** board with
the last 20 gatherings that real people attended, and how many came.

**Why now.** GA (cycle 08) measures real attendance. A keepsake gives people a reason to come and a
memory of having come, and the board shows newcomers, honestly, that people do meet here.

**How it works.**
- **Server:** in GA's service, after a gathering's hour, every profile the server counted present gets
  a member in `world_sets` (`keepsakes:<profileId>`) holding the gathering id. The gathering's record
  (already moderated title, place, time, measured count) is kept past expiry for the board, capped at
  100.
- **Client:** `Things` panel section; a Town Hall board view in `ReadingPanels.tsx`.
- **Storage:** `world_sets` / `activity_notes`. **No migration.**

**Abuse and honesty.** Only server-measured presence. Gatherings with fewer than 2 attendees make no
postcard and no board line. A title removed by moderation removes the postcards' title too (they
reference it by id).

**Phone cost.** None in the world.

**Size.** S-M, about 2 builder-days.

**Risks.** Depends entirely on how GA stores gatherings. It must be re-sized once GA is merged.

**Dependencies.** **GA** (cycle 08), hard.

**Suite:** two clients attend a forced-time gathering; both get the postcard; a third who left early
(under the presence rule) does not; the board shows the count; zero console errors.

**Needs owner.** No.

---

## Recommended slate (five, plus one)

| Merge order | Code | Size | Why in |
|---|---|---|---|
| 1 | **VR** "A new version is ready" | S | Tiny. It makes every later deploy, starting with the rest of this slate, land cleanly in open tabs. It helps only from the deploy after it ships, hence first. |
| 2 | **TD** Taking down the holiday pieces | S | The one candidate tied to a date (6 January). It makes the owner's ruling easy to follow without removing anyone's work. |
| 3 | **TW** The thaw | S-M | What the world looks like after the lights come down: no more flowers in the snow, snowdrops in February, blossom in April. Zero new programs or draw calls. Owns the phase function SG and RA build on. |
| 4 | **RA** Spring showers | M | The owner's own request, ready before 1 March, inside the existing snowfall program and budget, with the phone-readings gate. |
| 5 | **DW** Disk watch and backup download | S-M | Live-safety maintenance: nothing is ever pruned, the disk is 1 GB, and nobody knows how full it is. |
| (6) | **SF** Snowball fights | M | The social piece: fun that needs real people, while snow lies in January and February. Independent of the others except `SettingsPanel.tsx`; drop it first if capacity is short, or if the owner vetoes it. |

Total ≈ 12.5 builder-days with SF, 9.5 without. **No migration** in the slate (#8 stays free unless DW
finds it needs an index, which it must report before building). It adds **one** new server module
(SF's `snowplay`); the rest are additions to existing services.

**Why this slate.**
- **It plans for the calendar.** The lights come down (TD), the land shows late winter and then spring
  (TW), and rain arrives with spring (RA). SF uses the snow while it lasts.
- **It looks after the live machine** after a cycle that adds a lot (VR, DW).
- **Building depth** comes from TD now and SG next cycle, once TW's phases exist.
- It keeps the phone rules: one changed program (snowfall, still lazy), no new programs, nothing new in
  the first frame.

**Shared files in the slate, and who goes second.**

| File | Briefs | Rule |
|---|---|---|
| `shared/src/weather.ts` | TW (`seasonPhaseAt`), RA (showers, `wetnessAt`) | TW first; separate appended functions; RA must keep winter byte-identical |
| `shared/src/config.ts` | RA (`weather.rainEnabled`, shower chance), SF (`snowplay` block) | separate blocks |
| `shared/src/protocol.ts` | TD (`buildTakeDownSeasonal`), TW (`phase?`), RA (`wetness?`), VR (`buildId?`, `minClientProtocol?`), SF (`snowPlay`, `snowball`) | append-only, one block per brief; optional fields only on existing payloads |
| `server/src/weather/index.ts` | TW (phase, `SEASON_PHASE_FORCE`), RA (wetness, rain force, `RAIN_ENABLED`) | TW first |
| `server/src/env.ts`, `.env.example`, README env table | TW, RA, DW, VR | own rows |
| `server/src/http/admin.ts` | DW (two routes); TW and RA extend the existing weather override's fields | different functions |
| `server/src/building/index.ts` | TD only | — |
| `server/src/services.ts` | SF (one line) | — |
| `client/src/world/snowCover.ts`, `Terrain.tsx` | TW (season tint), RA (wetness) | TW first; one combined colour function, RA adds an input |
| `client/src/world/Snowfall.tsx`, `env.ts` (`applyWeather`) | RA only | — |
| `client/src/world/Nature.tsx`, `MeadowDecor.tsx` | TW only | — |
| `client/src/ui/Hud.tsx` | VR (`UpdatePill`), SF (snowflake button) | VR first; different components |
| `client/src/ui/panels/SettingsPanel.tsx`, `settingsStore.ts` | RA (label of the snow switch), SF (Snow play) | different rows |
| `client/src/ui/panels/PlayerCard.tsx` | SF only (after QL and MO from cycle 08) | — |
| `client/src/build/{BuildUi.tsx, actions.ts}` | TD only | — |
| `client/vite.config.ts`, `client/src/net/connection.ts` | VR only | — |
| `client/src/audio/*` | RA (rain bed), SF (one sound) | separate files/functions |
| `package.json`, `scripts/e2e-all.mjs` | one line each per new suite | ports in merge order after cycle 08's |

**Suites:** `e2e:update` (VR), `e2e:takedown` (TD), `e2e:seasons` (TW), `e2e:rain` (RA), DW's
restore script and server tests, `e2e:snowplay` (SF). QA runs `e2e:all` once more with
`E2E_WEATHER=on`, `SEASON_FORCE=spring` and `WEATHER_FORCE=rain:0.8` so every existing suite also
passes in the rain.

**Deploying.** As before, each merged brief is a deploy candidate only after the combined QA run.
`fly deploy` stays the owner's step. VR should be in the first deploy of the cycle.

## Hold for later

- **SG** Garden pieces for spring: next cycle, on top of TW's phases, in time for April.
- **AL** The almanac: after RA, so its first spring has rain days to show.
- **HI** Hello, newcomer: after a few weeks of MO in use. Marking newcomers is safer once moderation from
  the phone has proven itself.
- **KS** Keepsakes from gatherings: after GA has run with real people for a few weeks. If nobody
  gathers, keepsakes have nothing to remember.
- **SD** (held from cycle 08) The Seed House: its natural time is spring (March-April), as the
  cycle-10 headline, with SG's flower bed as a natural partner. Still the together feature that does
  not need people online at the same time.
- **RP** (held) Repaint a placed piece: still good filler; nothing changed.
- **SH** (held) Shop hours and shops on the map: still waiting for the currency question.
- **CU** (held) Currency: the owner's decision. "After a few weeks of real players" has not yet passed,
  and MO has not been used in anger (owner question 4).

## Considered and rejected (this cycle)

- **Ice skating on a frozen pond.** It changes movement rules and the recorded movement fixtures for a
  few weeks a year.
- **Sledding.** Same, plus slopes in the nav grid.
- **Snowball fights against keepers or "the town".** Simulated players; forbidden.
- **Automatic removal of holiday pieces after 6 January.** It contradicts the owner's 3 December ruling.
  TD only reminds.
- **"Put your decorations back up next December" (saved positions).** Eleven months away; land changes
  meanwhile and every piece must re-validate. Revisit in November.
- **Real-world weather by the player's location.** An external service, and it splits a shared world
  (cycle 08w R6/R7).
- **Puddles, splashes and wet reflections.** New shader work; desktop-only at best. Not for stage 1.
- **Thunder and lightning.** Flashes are an accessibility risk and a real-time light; not for a calm
  world.
- **A Valentine's period (hearts on the square).** A taste call nobody asked for, and the owner asked
  for seasons and weather rather than more holidays. Can be proposed if the owner wants it.
- **Adaptive quality using PR's readings.** Its size and shape depend on readings this committee
  cannot see. Propose once the owner shares a summary.
- **Off-machine automatic backups (to cloud storage).** A paid or external service: the owner's call
  (owner question 2). DW gives a manual download instead.
- **A second moderator / an in-game word-list editor.** No evidence it is needed until MO has been used.
- **Steadier tests beyond cycle 08's flaky-test fixes.** QA's chore list, not a product brief.

## Questions for the owner (four)

1. **Rain on phones.** Rain stage 1 uses the same phone rules and budget as falling snow. Once phone
   readings (PR) arrive, may the builder see a summary of them, and should phones get falling rain if
   snowfall costs them little? *Recommended: yes. Share the `/api/admin/perf` summary once there are
   about 20 phone readings. Phones get falling rain by default unless snowfall costs a median phone more
   than 15 % of its frame rate or caused any context loss; in that case phones get the grey sky, the wet
   ground and the sound but no streaks. `WEATHER_PHONE_PARTICLES=0` stays your instant off switch.*
2. **Copies of the world.** Today the only copies are Fly's daily volume snapshots. Do you want copies
   kept anywhere else, and may the volume be extended if it fills (`fly volumes extend` costs money)?
   *Recommended: no new service. Use DW's backup download to your own computer about once a week, keep
   Fly's snapshots, and decide on extending the volume only when DW's disk line passes 70 %.*
3. **Snowball fights.** It would be the first thing one player can do *to* another, even in fun. Is
   that welcome in Elsewhere? *Recommended: yes, as proposed: both players must switch Snow play on
   themselves, it is off by default, blocking and muting stop it, and there are no scores.*
4. **Currency (D4), the promised revisit.** You asked to revisit after a few weeks of real players.
   *Recommended: not yet. Revisit at the next cycle, once in-game moderation (MO) and gatherings (GA)
   have been used by real players for a few weeks, so we can see whether people are around enough for
   trade to mean anything.*
