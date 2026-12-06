# Elsewhere

A browser-based, persistent, multiplayer isometric 3D social world. Players create a small
character, enter a shared island (Town Square, café, Town Hall, woods, waterfront and a few
places that are not explained), walk around and into its buildings (the Café, General Store, Town
Hall, Workshop, Boathouse and two homes have furnished interiors you walk into through the door),
chat, sit on benches and chairs, ring the bell, leave notes in mailboxes and pick things up. The world remembers what real players did: a fountain that changes
as distinct players touch it, a dormant arch that wakes only when several players act together, a
Town Hall archive of world events, and a Gazette compiled from those events. There are no bots,
no simulated players and no invented activity; if nobody did anything, the Gazette says so.

Things go on inside the buildings (see [Building activities](#building-activities)): order a
drink from the barista and sip it, play the café piano for everyone in the room, take the stage,
take a free curiosity from the store, pin a notice and vote in the town poll at the Town Hall,
build the town's next project together at the Workshop (finished projects change the island for
good), light a hearth and sign the guest book in the homes, mend nets at the boathouse. The four
public buildings have **keepers** — a barista, a shopkeeper, an archivist and a tinkerer — who are
characters of the island, never players: they wear a "keeper" tag, are never counted online, never
chat and never appear in the Gazette or World Memory.

Players can also **build** (see [Player building](#player-building)): press **B** or the Build
button, pick a piece from the palette (floors, walls, windows, doorways, roofs, steps, fences,
gates, lamps, planters, furniture, rugs and signs with your own words), and place it on a grid on
open land. Everyone sees it live, it blocks movement like any wall, it survives restarts, and only
its builder (or a moderator) can remove it. Building is free for now.

Stack: TypeScript everywhere, npm workspaces (`shared/`, `server/`, `client/`). Server: Node 22,
Express 5, Colyseus 0.18, Postgres SQL (embedded PGlite by default, `pg` for Postgres/Supabase).
Client: Vite, React 19, three.js via @react-three/fiber, zustand. Architecture details:
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Quick start

Requires Node.js 22 or newer.

```sh
npm install
npm run build
SESSION_SECRET=$(openssl rand -hex 32) NODE_ENV=production npm start
# open http://localhost:2567
```

Without `NODE_ENV=production` you can omit `SESSION_SECRET` (an insecure development default is
used and a warning is printed).

## Local development

**Dev mode** (hot reload):

```sh
npm run dev
```

Starts the server with `tsx watch` on `PORT` (default 2567) and the Vite dev client on
http://localhost:5173. Vite proxies `/api`; the websocket client connects straight to the server
port (`VITE_SERVER_PORT`, defaulting to `PORT`, then 2567). Dev mode resolves `@elsewhere/shared`
from TypeScript sources, so no shared build is needed.

**Production mode** (one port):

```sh
npm run build                      # shared/dist, server/dist, client/dist
NODE_ENV=production SESSION_SECRET=<at least 32 random chars> npm start
```

`npm start` runs `node server/dist/index.js`, which serves the built client, `/api/*`, Colyseus
matchmaking (`/matchmake/*`) and the websocket on the single `PORT`.

Configuration is read from environment variables. A `.env` file in the repository root is loaded
at boot if present (copy `.env.example`); variables already set in the real environment win.

URL flags useful for testing: `?autojoin=1` skips onboarding and joins as a random guest. Dev
builds additionally accept world overrides (`?time=&fountain=&portal=&runes=&weather=&quality=`).

## Environment variables

All are optional in development. Source of truth: `server/src/env.ts` (server) and
`client/vite.config.ts` (dev client); `.env.example` lists the same set.

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `2567` | HTTP + websocket port (client, REST, matchmaking, websocket). |
| `NODE_ENV` | (unset) | `production` enables the production safety checks and 1 h static caching. |
| `SESSION_SECRET` | insecure dev default | HMAC secret for session tokens. **Required, at least 32 chars, when `NODE_ENV=production`**; the server refuses to start otherwise. Changing it invalidates all sessions. |
| `ADMIN_TOKEN` | (unset) | Enables `/api/admin/*` (at least 16 chars; refused at boot if shorter in production). Unset: admin routes answer 404. |
| `MODERATOR_PROFILES` | (unset = no moderators) | Brief MO: comma-separated profile ids that may moderate from inside the game (Settings → You → Your island id). A listed id that is missing or a **guest** profile gets one warning line at boot and is not active until that profile registers (checked again on every action, so no restart is needed then). On Fly: `fly secrets set MODERATOR_PROFILES=<your island id>` (restarts the server). |
| `DATABASE_URL` | (unset) | Postgres / Supabase connection string. Unset: embedded PGlite. |
| `DATA_DIR` | `server/data` | Local persistence directory; PGlite lives in `$DATA_DIR/pglite`. Relative paths resolve against the server's working directory. |
| `CLIENT_DIST` | `client/dist` | Built client directory to serve. |
| `TRUST_PROXY` | (unset) | `1`/`true`: per-IP rate limits use `Fly-Client-IP`, else the last `X-Forwarded-For` entry. Only behind a proxy that sets them. |
| `SUPABASE_JWT_SECRET` | (unset) | Accept Supabase access tokens signed with this HS256 secret. |
| `SUPABASE_URL` | (unset) | Accept Supabase RS256/ES256 tokens via the project's JWKS; also enables the `iss` check. |
| `DAY_LENGTH_MINUTES` | `48` | Real minutes per in-world day. The clock epoch is persisted. |
| `GAZETTE_INTERVAL_MINUTES` | `360` | How often a Gazette issue is compiled (only if there were events). |
| `GAZETTE_EARLY_EVENTS` | `3` | Young world: before the first issue exists, publish once this many significant events are recorded... |
| `GAZETTE_EARLY_DELAY_SECONDS` | `60` | ...this many seconds later. |
| `FOUNTAIN_STAGES` | `5,15,40` | Contributions (one per player per world-day) needed for fountain stages 1, 2, 3. |
| `FOUNTAIN_STAGE_DISTINCT` | `3,8,20` | Minimum distinct players for each stage. |
| `PORTAL_RUNES_REQUIRED` | `2` | Distinct players who must light different rune stones within the window (min 1). |
| `PORTAL_WINDOW_MS` | `20000` | How long a lit rune stays lit. |
| `PORTAL_AWAKE_MS` | `600000` | How long the portal stays awake. |
| `BELL_CHORUS_PLAYERS` | `3` | Distinct players ringing the bell within 8 s for its other voice (min 2). |
| `GATHERING_THRESHOLD` | `6` | Players in one place that count as a gathering (min 2). |
| `DRINK_MINUTES` | `4` | Café: how long a drink lasts in hand (it also runs out after 6 sips). |
| `STORE_TAKES_PER_DAY` | `1` | General Store: free curiosities one player may take per world-day. |
| `NOTICE_MAX_PER_PLAYER` | `2` | Town Hall: notices one player may have up at once. |
| `NOTICE_EXPIRY_HOURS` | `72` | Town Hall: how long a notice stays up (real hours). |
| `POLL_PERIOD_DAYS` | `1` | World-days per town-poll question (the result is recorded when the period ends, if anyone voted). |
| `WORKSHOP_STAGE_CONTRIBUTIONS` | `6,10,14` | Workshop town project: pieces of work needed for each stage (one entry per stage; the last stage finishes the project). |
| `WORKSHOP_STAGE_DISTINCT` | `2,3,4` | Minimum DIFFERENT players for each stage. |
| `WORKSHOP_DAILY_CONTRIBUTIONS` | `3` | Pieces of work one player may do per world-day. |
| `WORKSHOP_MIN_PROFILE_AGE_MINUTES` | `30` | A profile counts towards a stage's DIFFERENT players only once it is at least this many minutes old (`0` = every profile counts at once). Its work still counts, and it is still named in the Gazette. See "Glazes for the kiln" below for what this does and does not prevent. |
| `HEARTH_MINUTES` | `20` | Homes: how long a lit hearth burns (real minutes). |
| `NET_SECTIONS` | `5` | Boathouse: sections per net (one mend per player per world-day). |
| `BUILD_ENABLED` | on | `0`/`false` switches player building off (placements are refused with "Building is switched off"; existing pieces stay). |
| `BUILD_RANGE` | `9` | Max distance (m) from the builder to a piece's centre. |
| `BUILD_MAX_PER_PLAYER` | `400` | Pieces one profile may own at once. |
| `BUILD_MAX_PER_WORLD` | `6000` | Pieces in one world. |
| `BUILD_RATE_CAPACITY` / `BUILD_RATE_PER_SECOND` | `8` / `2` | Per-profile token bucket for place, remove, clear and edit (survives reconnects). |
| `BUILD_CLEAR_DAILY` | `20` | Clears one profile may make per real day: a bush or small rock uses 1, a tree 3. |
| `BUILD_REGROW_HOURS` | `24` | A cleared plant grows back after this long, unless something is built within 1.5 m (a tree: 3 m) or someone stands on it. |
| `BUILD_UPSTAIRS` | on | Stairs and Loft ladders you can build and climb. `0`/`false` switches them off: placing stairs or a ladder is refused ("Stairs are switched off" / "Ladders are switched off"), existing ones stay (drawn, not climbable), everyone stays on the ground and a saved upstairs position resumes on the ground. |
| `PLAYER_JUMP` | on | Jumping: Space on a keyboard, a double-tap on a phone. `0`/`false` switches it off: the server refuses jumps and the client (told in `welcome.jump`) does nothing on Space (it still stands you up from a seat) or a double-tap. |
| `WEATHER_ENABLED` | on | Weather and seasons: `0`/`false` = always `clear`, snow cover 0 (existing snowmen melt within a minute of the first room opening); the season and the winter-lights period are unchanged, and an explicit `WEATHER_FORCE` / `WEATHER_FORCE_COVER` still applies. |
| `WEATHER_FORCE` | (unset) | `clear`, `overcast`, `snow` or `rain`, or with an intensity `snow:0.6` / `rain:0.8`. Holds that weather until unset. `rain` is refused with a warning while `RAIN_ENABLED=0`. |
| `WEATHER_FORCE_COVER` | (unset) | `0`..`1`: hold the snow lying on the ground at this value (screenshots, tests). |
| `SEASON_FORCE` | (unset) | `winter` / `spring` / `summer` / `autumn` instead of the date's season (the weather model uses it too). |
| `FESTIVE_FORCE` | (unset) | `on` / `off` instead of the winter-lights period (1 Dec – 6 Jan UTC). |
| `SEASON_PHASE_FORCE` | (unset) | `deep_winter` / `late_winter` / `early_spring` / `spring` / `summer` / `autumn` (the middle of it), or e.g. `spring:0.2`: force the land's season phase (tests, screenshots; see "The land through the year"). Beats `SEASON_FORCE`'s phase; weather and snow are not affected. |
| `WEATHER_SEED` | the world id | Seed of the deterministic weather (tests: a fixed string). |
| `WEATHER_SLOT_MINUTES` | `30` | Real minutes per weather slot (at least 1; tests: `1`). |
| `WEATHER_PHONE_PARTICLES` | on | `0`/`false`: phone and safe clients draw no falling snow (snow cover and lights stay). The operator's lever if a phone struggles. |
| `RAIN_ENABLED` | on | Rain (spring showers, Brief RA): `0`/`false` = no rain anywhere — a rain front is sent as `overcast`, `WEATHER_FORCE=rain` is refused with a warning, the admin route refuses rain. |
| `RAIN_PHONE_PARTICLES` | off | `1`/`true`: phones draw falling rain streaks (at most 600). Off by default: phones still show rain by the wet ground, the grey sky and the HUD weather chip. `WEATHER_PHONE_PARTICLES=0` beats it. |
| `PERF_READINGS_ENABLED` | on | `0`/`false`: phone readings off — `/api/perf-reading` answers 404, Settings hides "Send this reading", the phone prompt never shows. |
| `GATHERINGS_ENABLED` | on | Gatherings ("What's on"): `0`/`false` = no posting and no list; the panel says gatherings are paused. Stored gatherings stay. |
| `GATHERING_MIN_PROFILE_AGE_MINUTES` | `30` | A profile must be this old (minutes since it was created) to post a gathering. Tests: `0`. |
| `GATHERING_LEAD_MINUTES` | `15` | The earliest start a gathering may have, in minutes from now. Tests: `1`. |
| `GATHERING_DURATION_MINUTES` | `60` | How long a gathering lasts (attendance is counted during it). Tests: `2`. |
| `BUILD_ID` | (unset: read from `client/dist/index.html`) | Brief VR: override the client build id the server announces (tests). Up to 128 letters, digits, `_`, `-` or `.`; anything else is ignored with a warning. Unset, the id is the entry chunk's file name (`index-….js`) read once at boot, or nothing when there is no built client (dev): then no "updated" pill ever shows. |
| `PRUNE_TRIVIA_DAYS` | `0` (off) | Whole days: nightly at 04:00 UTC delete `world_events` with significance 0 (bells rung, returns, sits, pick-ups…) older than this. Off unless set; anything not a whole number keeps it off. Nothing else is ever deleted by it. |
| `PRUNE_SESSIONS` | on | `0`/`false`: keep login sessions that expired, or were signed out, more than 30 days ago (on: delete them nightly; they can never be used again). |
| `DISK_WARN_PCT` | `70` | The disk line in the log (at boot and daily) is a warning above this much of the volume used; above 85 % an error line every 6 h. |
| `SNOWPLAY_ENABLED` | on | Snowball fights ("Snow play"): `0`/`false` = every throw refused (`no_snow`), the top-bar snowflake pill and the touch snowball button hidden. Nothing is stored either way. |
| `YETI_ENABLED` | on | The wild [snow yeti](#the-snow-yeti): `0`/`false` = it never appears (waves refused `absent`). Nothing is stored either way. |
| `YETI_FORCE` | (unset) | `on`: the yeti is out whatever the season and snow; `off`: never out. Unset: winter with snow on the ground (see the section). Memory-only `POST /api/admin/yeti` can override it. |
| `ELSEWHERE_DEBUG` | (unset) | `1`: extra server diagnostics (e.g. logs refused out-of-range interactions). |
| `VITE_SERVER_PORT` | `PORT`, then `2567` | Dev client only: server port the Vite client connects to. Read from the shell, not from `.env`. |

Defaults for everything not configurable by env (speeds, rates, radii, rate limits, cooldowns)
live in `shared/src/config.ts`.

## Database

Migrations run automatically at boot (`server/src/persistence/migrations.ts`, tracked in
`schema_migrations`).

- **PGlite (default).** Nothing to install. Data lives in `$DATA_DIR/pglite`; back up that
  directory (with the server stopped) to back up the world. One server process per data dir.
- **Plain Postgres.** Create a database and set
  `DATABASE_URL=postgres://user:pass@host:5432/elsewhere`. The server uses a pool of 8 connections.
- **Supabase.** Use the project's connection string (the pooler URL) as `DATABASE_URL`. TLS is
  enabled automatically for URLs containing `sslmode=require`, `supabase.co` or `supabase.com`,
  **without certificate verification** (`rejectUnauthorized: false`), see limitations below.

## Authentication

- **Guest (default).** Onboarding creates a guest profile; an opaque HMAC-signed token
  (`es1.…`, only its sha256 is stored) is kept in the browser's localStorage and resumes the same
  profile after reloads and server restarts.
- **Account.** Players can register (username + password, scrypt-hashed) during onboarding or
  upgrade their guest profile later from Settings (same profile kept). Login has per-username
  lockout and per-IP rate limits. Logout revokes the token.
- **Supabase Auth (optional).** With `SUPABASE_JWT_SECRET` and/or `SUPABASE_URL`, a Supabase
  access token is accepted wherever a session token is; its `sub` maps to a registered profile.

## Multiplayer server configuration

| Setting | Where | Value |
|---|---|---|
| Room capacity | `CONFIG.network.maxClientsPerRoom` | 50 players per room instance |
| Instances | Colyseus `joinOrCreate` | A new instance of the `world` room is created when the current one is full. All instances share persistent world state (fountain, portal awakenings count, memory, Gazette, mail, profiles); transient state (lit runes, bell chorus, chat history, seats) is per instance. |
| Tick / patch rate | `CONFIG.network.tickRateHz`, `patchRateHz` | 20 Hz / 20 Hz |
| Client move send rate | `CONFIG.movement.sendRateHz` | 15 Hz; server clamps to run speed x 1.35 |
| Reconnect grace | `CONFIG.network.reconnectGraceSeconds` | 20 s |
| Day length | `DAY_LENGTH_MINUTES` | 48 min |
| Collective thresholds | `FOUNTAIN_*`, `PORTAL_*`, `BELL_CHORUS_PLAYERS`, `GATHERING_THRESHOLD` | see table above; `GET /api/world` lists the active rules |
| Gazette timing | `GAZETTE_INTERVAL_MINUTES`, `GAZETTE_EARLY_*` | 6 h cadence; first issue 60 s after 3 significant events |

Horizontal scaling across several Node processes is not implemented (Colyseus presence/driver is
the default in-process one).

## Deployment

The server is a single process on a single port.

- **Container.** `docker build -t elsewhere .` then
  `docker run -p 2567:2567 -e SESSION_SECRET=... -v elsewhere-data:/data elsewhere`.
  The image is multi-stage, runs as the non-root `node` user, sets `NODE_ENV=production`,
  `DATA_DIR=/data` (a volume) and has a health check on `/api/health`.
- **Persistence.** Either mount a persistent volume at `DATA_DIR` (PGlite) or set `DATABASE_URL`.
  Without either, the world is lost when the container is replaced.
- **Reverse proxy.** Forward all paths (including `/matchmake/*` and websocket upgrades) to the
  one port; enable websocket upgrade (`Upgrade`/`Connection` headers) and generous read timeouts.
  Set `TRUST_PROXY=1` so per-IP rate limits use the address the proxy appends to `X-Forwarded-For` (the last entry). Terminate TLS at the proxy;
  the production client connects to the page's own origin, so no client configuration is needed.
- **Secrets.** Set `SESSION_SECRET` (32+ random chars) and, if you want admin tools,
  `ADMIN_TOKEN` (16+ chars). Never put them in the client build; nothing in `client/` reads them.
- Built client assets are served with 1 h caching; production source maps are published next to
  the bundles (`client/vite.config.ts` `sourcemap: true`).

### Deploying and updates

`index.html` is served with `Cache-Control: no-cache`, so a reload always gets the newest page. The server
reads its client build id (the entry chunk's file name, e.g. `index-B2x9kQ.js`; nothing else) once at boot and
sends it in every `welcome` and in `/api/health` (`buildId`). After a deploy, open tabs reconnect as before;
when the id differs from the one the page was loaded with, the top bar shows **Elsewhere was updated ·
Reload**. On phones (720 px wide or less, or landscape 500 px tall or less) it is two compact round buttons, a
reload mark and ✕, the other pills' height, whose accessible names are the full words. The top bar stays one
row whatever pills show (update, clock, count, Snow play): when they would not fit, the wordmark yields first
(smaller without the place name, then hidden), then the count's "here", then the clock's weather icon, then
the "Reload anyway" words get a little smaller (`client/src/ui/topBarFit.ts`). No world label (names, keepers, the yeti) and no place title card is drawn
under the readings prompt, a top-bar pill or a toast (`client/src/ui/labelShield.ts`). It never reloads by itself, and it waits while a panel or a
player's card is open, the chat is open or being typed in, or build mode is on. With unsent text left in the
chat, Reload first says "Unsent message · Reload anyway" (on phones the clock and count step aside for those
words until the player answers). ✕ hides it until the next different build. If a
deploy changed the protocol version, the server refuses the old tab's join (`protocol_mismatch`): the tab stops
trying and shows "Elsewhere was updated. Please reload to keep playing." with one Reload button (still a tap;
any unsent chat text is shown there to copy). If the page cannot read its own build id (a browser that reports
the module URL differently), there is simply no pill. Checked by `npm run e2e:update` (port `UPDATE_PORT` 2716).

## Testing

| Command | What it runs |
|---|---|
| `npm run typecheck` | builds shared type declarations, then `tsc --noEmit` per workspace |
| `npm test` | vitest: `shared/test`, `server/test`, `client/test` |
| `npm run build && npm run e2e:all` | every production-server browser suite below, one after another by default, with one summary: a table of suite, checks passed/total, time, render profile and the frame meter's median p50 per client (ms), the total wall-clock, and `e2e-results/summary.json` (+ each suite's log and result file in `e2e-results/`, gitignored); exit ≠ 0 if anything failed, 2 if the build is older than the sources. `--only build,build2`, `--repeat N` (every run must be green), `--jobs N` (up to N suites at a time, default 1; see [Test render profile](#test-render-profile-and-timings)), `--with-player` (adds `e2e-player`), `--with-ui` (adds `e2e-ui`; needs `E2E_ADMIN_TOKEN` and `E2E_URL`), `--list`. Screenshots that a suite would write to `docs/screenshots/` go to `e2e-results/shots/` instead. Every suite runs with the low-cost test render profile unless `E2E_GFX=full` |
| `npm run build && npm run e2e:doors` | door-walk audit (diagnostic): own production server (port `DOORS_PORT`, default 2643), an emulated Pixel 7 (touch only) walks by tap-to-move hops from each of the 8 spawn points to each of the 8 walk-in doors (incl. the Post House, House 3) and back; per route taps, walked / straight metres, time, server corrections, stalls (path active but < 0.2 m progress for 5 s, with snapshot, screenshot and nav-grid dump) and early stops; table to stdout, everything to `e2e-results/doors.json`. `--doors town_hall,cafe`, `--spawns 1,8`, `--no-return`, `--route-timeout S`, `--hop-margin 0.06` (longer hops: taps nearer the screen edge), `--tap-door` (tap the door itself once it is on screen); exit 0 unless `--strict` |
| `npm run build && npm run e2e:acceptance` | MVP acceptance: spawns its own production server (port `ACCEPT_PORT`, default 2620, fresh temp data dir, lowered fountain/Gazette thresholds), one desktop (1440x900) and one emulated phone (Pixel 7, touch) browser through the real onboarding; 17 named checks incl. restart persistence, audio and zero console errors; graphics set to "low" for headless speed; screenshots to `docs/screenshots/acceptance/` |
| `npm run build && npm run e2e:activities` | building activities: own production server (port `ACT_PORT`, default 2633, fresh temp data dir, **lowered** `WORKSHOP_STAGE_CONTRIBUTIONS=2,2 WORKSHOP_STAGE_DISTINCT=2,2`), a desktop and a phone browser through the real UI; 12 named checks — same keeper state on both, hearth, guest book, notice board, town poll (real tally 2), barista drink seen in hand by the other, piano notes received + played by the other's audio graph, the town project finished by both (stage advance + lanterns outside), online count stays 2 with keepers on duty, everything still there after a server restart, zero console errors. Screenshots with `ACT_SHOTS=<dir>` |
| `npm run build && npm run e2e:interiors` | walk-in interiors: own production server (port `INT_PORT`, default 2631), a desktop and a phone browser; 9 named checks — click-to-move into the Café through its door, keyboard walking in and out, cutaway open inside / closed outside, name tags + speech bubble + interaction prompt indoors, an indoor chair seen seated by the other client, walls hold, zero console errors |
| `npm run build && npm run e2e:build` | player building: own production server (port `BUILD_PORT`, default 2634, fresh temp data dir), a desktop and a phone (Pixel 7, touch) browser through the real build UI; 11 named checks — palette, a hut built by A (floor, walls, doorway, window, roof, lamp, sign with text) seen identically by B, a protected spot and a spot on another player refused with a visible reason, B cannot remove A's piece and forged remove/place messages are refused by the server, B blocked by A's wall but walking in through A's doorway (server positions), B builds by touch, A removes a piece and B sees it go, everything still there after a server restart, a late joiner receives every piece, zero console errors. Screenshots with `BUILD_SHOTS=<dir>` |
| `npm run build && npm run e2e:combined` | cross-feature checks (interiors × building × activities): own production server (port `COMB_PORT`, default 2636, fresh temp data dir, `DAY_LENGTH_MINUTES=480` so the keepers stay on duty for the whole run), a desktop and a phone browser; named checks — build mode refuses interiors, door aprons, keeper routes and stations with a visible reason (UI and forged messages; plus a rulebook sweep), a wall line by the Café door does not seal it (click-to-move in and out; no door of any building can be sealed by legal pieces), inside the Café the keeper's KEEPER tag + a player's tag and speech bubble + online count 2, build mode toggled indoors then E on the barista, a drink held through build mode, a server restart with pieces / notice / workshop progress / lit hearth and exactly the server's migrations on the fresh DB (1-7; the id list is read from `server/dist/persistence/migrations.js`), phone layouts 390x844 + 844x390 hit-tested (screenshots to `docs/screenshots/combined/`, `COMB_SHOTS=0` disables), HTML in a sign and a notice shown as text, zero console errors. `COMB_LEGACY_DATA_DIR=<dir>` adds a check that a DB made by an older server migrates to that list (with `qa-token.txt`, `qa-profile.txt` and `qa-secret.txt` in that dir it also checks that the saved guest resumes its profile) |
| `npm run build && npm run e2e:build2` | building round 2: own production server (port `BUILD2_PORT`, default 2635), a desktop and a phone (touch) browser through the real UI; 16 named checks — the "Clear bush" offer and clearing, a two-storey house built with stacking, the run and the storey control (stacking checked at all four camera rotations), one gable roof from the roof tool, a name board over the door, furnishing incl. a table lamp on the table, identical pieces on both, the name prompt on approach, sitting on a built chair seen by the other, a kept tree (The Woods) / protected plant not clearable with its reason (UI + forged) while a clearable tree is offered "Clear tree", a cleared rock walked through (server positions), a hut + roof + stacked wall by touch, restart persistence (pieces and cleared plants), late joiner, zero console errors. Screenshots with `BUILD2_SHOTS=<dir>` |
| `npm run build && npm run e2e:roofs` | roofs attach: walls staged through the real server path, then the production server restarts with its DEFAULT settings (port `ROOFS_PORT`, default 2674, fresh temp data dir); a desktop (mouse) and a phone (touch) browser; 15 named checks — 10 ordinary houses roofed in one click / one tap + Place (one and two storeys aimed at the ground floor, doors + windows in every side from inside, an odd 3 m side with its gap with the storey control locked on the wrong storey, a wall left out, an open porch from inside by touch, 2x2 and 2x3, a 6x4 with a neighbour's west wall and a garden wall at a corner, a 2x2 next to House 1 with shortened eaves) at all four camera rotations, the other client sees each roof; a hip roof put on with the dock's Hip choice, seen by both, with the build layer's triangle count before and after; the exact reason shown for two sides only, half walls, someone else's walls and too far (nothing placed); an L-shaped house propped on a slope roofed in one click with ONE joined L roof piece, seen by the other client; zero console errors. Screenshots with `ROOFS_SHOTS=<dir>` |
| `npm run build && npm run e2e:terrain` | removing trees and building on slopes: own production server (port `TERRAIN_PORT`, default 2676, fresh temp data dir, default settings), a desktop (mouse) and a phone (touch) browser; 7 named checks — the phone clears a tree by touch (clear tool → tap the tree → Clear tree) and both see it gone (not drawn, collider off), the desktop walks onto its trunk's spot (server position) and the phone builds a crate there; the desktop builds a 2x2 hut on a 0.57 m slope through the UI (the ghost green and propped, every piece on one level, stone foundation drawn on both), roofs it in one click and walks in up the steps onto the floor (standing on the boards); a kept tree in The Woods says why and offers no Clear, a too-steep spot says how high its foundation would be (nothing sent); a server restart keeps the hut, its level and the cleared tree; zero console errors. Screenshots with `TERRAIN_SHOTS=<dir>`; `CLIENT_DIST` serves another client build |
| `npm run build && npm run e2e:drag` | drag to build: own production server (port `DRAG_PORT`, default 2677, fresh temp data dir, default settings), a desktop (mouse) and a phone (touch) browser; 5 named checks — the desktop drags a 4 m wall run (Line) and a 2 x 2 floor rectangle (Area) and the server (a fresh protocol client's snapshot) holds exactly those six, seen by the phone; the phone drags a fence run of 5 on a 0.8 m slope by touch and taps Place (all on the ground storey on both, the camera did not pan); a 16-cell area with 3 blocked cells puts in 13 and the 3 stay red with their reasons (hover says why); in Single mode a drag still pans the camera and a click places one piece; Undo removes the single piece, then the whole 13-floor drag in one step on both; zero console errors. Screenshots with `DRAG_SHOTS=<dir>` |
| `npm run build && npm run e2e:built-interiors` | built interiors: own production server (port `BINT_PORT`, default 2641, fresh temp data dir), a desktop and a phone (touch) browser; a 4 x 4 hut (doorway, window wall, house roof, bed, rug, table + lamp, a picture on a far wall and one on a camera-facing wall) and a two-storey hut built and furnished through the real UI; 11 named checks — walking in opens the room (camera-side walls cut, roof gone) while the other player outside sees it whole, the cut follows four camera rotations, the camera-side picture hides with its wall while the far picture and the furniture stay, doorway hysteresis (≤ 1 toggle in 3 s on the threshold), everything back within 1 s of walking out, the phone player gets it by tap-to-move, the upper storey of the two-storey hut hidden from its ground floor, a table lamp placed on a table seen through a cut wall, draw calls inside = outside = before the feature (`BINT_BASELINE_DRAWCALLS`, 19), zero console errors. Screenshots with `BINT_SHOTS=<dir>` |
| `node scripts/build-screenshots2.mjs [devUrl] [serverUrl]` | stages showcase houses through the real server path on a scratch dev server and shoots the round-2 views (houses day/night, sign close-ups, the interior, palette, storey control, clear offer) → `docs/screenshots/build/` |
| `node scripts/build-screenshots.mjs [devUrl]` | builds a cottage through the real UI (dev client) and shoots palette / valid + refused ghost / the cottage by day and night on desktop and phones → `docs/screenshots/build/` (`SHOTS_ADMIN_TOKEN` clears leftovers of an earlier run) |
| `npm run build && npx tsx --conditions=source scripts/build-scale.mts [--pieces 2000] [--bots 30] [--tokens <file>]` | seeds N pieces through the real server path and measures join, bytes, render cost and server timing (numbers under "Player building"). Seeders and walkers join with guest tokens through the server's normal limits (`scripts/lib/guestTokens.mjs`, no bypass): first run against a fresh server creates guests at the server's guest rate (about 1 per 5 s after the first 10); later runs reuse them. This script starts its own server on a fresh data dir each run, so here every run creates its 38 guests again (about 2.5 min) |
| `node scripts/interior-screenshots.mjs [devUrl]` | every interior day/night on desktop and phone + exteriors at night + the four camera rotations → `docs/screenshots/interiors/` (dev client; uses `?inside=`) |
| `npm run build && npm run e2e:phone` | phone layout: own production server (port `PHONE_PORT`, default 2642, fresh temp data dir), desktop A + Pixel 7 B rotated to 915x412 (touch); 11 named checks — collapsed landscape build strip coverage (≤ 20% area / ≤ 25% height), a hut built only through the strip (storey control, roof tool, signpost words) seen identically by A, ghost within 0.5 m of a tap with the camera focus shifted (solved independently from the published camera), tap-to-move with the piano peeking, Report from the strip (server list), no overlapping controls at 915x412 / 844x390 / 390x844, portrait piano peek ≤ 40% height with B and the piano uncovered within 1 s, notes heard by A, handle peek ↔ full and the camera easing back, notice board going full on typing, desktop dock / piano rects identical to `docs/screenshots/phone/before.json`, zero console errors. `PHONE_MODE=before` measures an older build; screenshots to `docs/screenshots/phone/` |
| `npm run build && npm run e2e:blank` | never a blank page on a phone: own production server (port `BLANK_PORT`, default 2702, fresh temp data dir), Pixel 10 Pro XL class phone (412x915, DPR 3.5, touch), failures injected in the page; 11 named checks — avatar-preview WebGL context refused: flat preview with the reason, "Try 3D again", guest still finishes onboarding; "Try 3D again" brings the 3D preview back; preview context lost and restored; world context lost while playing and restored; world WebGL refused: error screen with the message and a working "Try again"; localStorage throwing; the world starts at graphics mode Phone (pixel ratio ≤ 2, ≤ 2.5 MP, no MSAA, shadow map ≤ 512); a world context lost and not restored shows the graphics diagnostics and "Try again" brings the world back in Safe mode; WebGL refused even in Safe: the error screen says reload / close other tabs; a remembered step-down shows the one-per-page "simpler graphics" notice, which opens Settings → Display, and picking Auto while Auto is already selected clears the memory and remounts the world at Phone; no uncaught page errors. `BLANK_ONLY=1,3` runs only those checks; screenshots to `docs/screenshots/blank/` |
| `npm run build && npm run e2e:camera` | turning the view: own production server (port `CAMERA_PORT`, default 2644), desktop + Pixel 7; 9 named checks — desktop turn buttons with key tooltips; a full circle by button, by `]` and by right / middle drag, each step followed by W going screen-up and click-to-move arriving (server positions); touch button + two-finger twist turn, a pinch zooms without turning; the Café cutaway open and the player on screen at all four sides (desktop + phone); in build mode `]` turns the view, R the piece, and the ghost stays under the still pointer; turning while seated; zero console errors. Screenshots to `docs/screenshots/camera/` |
| `npm run build && npm run e2e:homes` | homes: own production server (port `HOMES_PORT`, default 2671, fresh temp data dir), desktop A + Pixel 7 touch B (+ a late desktop joiner C); 8 named checks — A builds a 4 x 4 hut with a name board through the real UI and makes it home from the selection card (both snapshots list it), B walks up by tap-to-move and reads "Fern Cottage · A’s home · 1 inside" while A stands inside and no count once A has left, B's map has no pin until A switches it on (then within 2 s), B blocks A and the pin goes, unblocks and it is back, A removes the roof and the home is cleared on both with a notice to A, re-roofed + home again + pin on survive a server restart and C sees the label and the pin, a forged `homeSet` from B on A's house and on B's bare floor tile is refused with reasons, zero console errors; plus a setup check of the Home panel without a home. Screenshots to `docs/screenshots/homes/` (`HOMES_SHOTS=0` disables) |
| `npm run build && npm run e2e:posthouse` | letters at the Post House: own production server (port `POSTHOUSE_PORT`, default 2675, fresh temp data dir, `BUILD_RANGE=400` and `LETTERS_PER_PAIR_PER_DAY=3`), desktop A + Pixel 7 touch B + desktop C; 5 named checks — A walks into the Post House by click-to-move (cutaway open, "Write a letter" prompt at the desk), B makes and pins a home (protocol helper with B's own token) and A writes to B from the desk through the panel and sees only "Posted." while B's Home panel shows "1 letter waiting", B reads it at the pigeonholes by tap-to-move (shown as text) and C's forged `letterList` / `mailRead` / `mailSend` get nothing, B blocks A and A's next letter is refused with "This letter can’t be delivered.", zero console errors. Logic is in `server/test/letters.test.ts`. Screenshots with `POSTHOUSE_SHOTS=<dir>`; `POSTHOUSE_CLIENT_DIST` serves another client build |
| `npm run build && npm run e2e:homedoor` | things by your home's door: own production server (port `HOMEDOOR_PORT`, default 2678, `BUILD_RANGE=400`, `DAY_LENGTH_MINUTES=1`), desktop A + Pixel 7 touch B; 5 named checks — A's home (staged with A's own token) shows a letterbox and a book on both clients at the same spots, B writes to A from A's player card and A reads it at A's letterbox while B's forged letterbox interact / list get nothing, B signs A's book from inside and A sees it live and takes it down (gone on B), A blocks B and B's next signing (next world day) is refused with "You can’t sign this book.", zero console errors. Logic is in `server/test/homeDoor.test.ts`, `shared/test/homeDoor.test.ts`, `shared/test/resolverChain.test.ts`. `HOMEDOOR_CLIENT_DIST` serves another client build (needed when the checkout path has a dot directory, e.g. `.claude/worktrees`, which the static server refuses) |
| `npm run build && npm run e2e:meadow` | Cove Meadow (new land): own production server (port `MEADOW_PORT`, default 2691, fresh temp data dir, default settings), desktop A (1440x900, mouse) + Pixel 7 touch B (+ a late desktop joiner C); 4 named checks — A walks by click-to-move from the Residential lane onto the meadow (server position on the new land, off the old island), B on the meadow sees buildable overlay cells and builds a 2x2 hut with a roof by touch (floor, walls, doorway, the roof tool) and A sees every piece, after a server restart the hut is there and C's map shows the new coast and the "Cove Meadow" label, zero console errors. Logic: `shared/test/meadow.test.ts` (old-land heights bit-identical, frozen nature, reachability, the new coast). `MEADOW_SHOTS=<dir>`; `MEADOW_CLIENT_DIST` serves another client build |
| `npm run build && npm run e2e:roomdrag` | room drag and "Floor this room": own production server (port `ROOMDRAG_PORT`, default 2693, fresh temp data dir, default settings), desktop A (mouse) + Pixel 7 touch B; 3 named checks — A in Room mode drags one 4 x 4 room on flat ground and the server (a fresh protocol client's snapshot) holds 7 walls + 1 doorway, seen by B; B drags a 4 x 4 room on a 0.56 m slope by touch and taps Place (every piece on one level, the floors placed) and A walks in up the door steps onto the boards (server position); A in an older floorless propped hut taps **Floor this room** and the floors appear on both at the hut's level with A standing on the boards, zero console errors. Logic: `client/test/roomDrag.test.ts`. `ROOMDRAG_SHOTS=<dir>`; `CLIENT_DIST` serves another client build |
| `npm run build && npm run e2e:glaze` | the Workshop's glaze colours: own production server (port `GLAZE_PORT`, default 2696, fresh temp data dir; `WORKSHOP_STAGE_CONTRIBUTIONS=2,2,2`, `WORKSHOP_STAGE_DISTINCT=2,2,2`, `WORKSHOP_DAILY_CONTRIBUTIONS=1000`, `WORKSHOP_MIN_PROFILE_AGE_MINUTES=0`); B's 4x4 walls are staged with B's own token on a staging server (`BUILD_RANGE=400`, where a forged locked wall is refused), then the real server runs 3 named checks — desktop A (anvil) and Pixel 7 touch B (kiln) play all seven projects through (the four swatches greyed with "stage 1 of 3" before, unlocked on both palettes after), B puts a sea-green house roof on its walls by tap + Place and A has it sea-green, still unlocked (and still sea-green) after a server restart, zero console errors. Logic: `shared/test/glaze.test.ts`, `server/test/glaze.test.ts`. `GLAZE_SHOTS=<dir>` also stages two more houses (sage + honey, oxblood + sea-green) and shoots each by day and after dusk; `GLAZE_CLIENT_DIST` serves another client build |
| `npm run build && npm run e2e:stairs` | stairs you can build and climb: own production server (port `STAIRS_PORT`, default 2697, fresh temp data dir, `BUILD_RANGE=400`, `DAY_LENGTH_MINUTES=3`, `BUILD_UPSTAIRS` at its default), desktop A + Pixel 7 touch B; A's 6 x 8 m two-storey house is staged with A's own token; 5 named checks — A places the Stairs through the build UI and B sees the flight, A walks up with the keyboard (server level 1, server y the floor top; B draws A there within 0.1 m with a name tag) and walks down by tapping a ground spot outside (the route goes down the flight), B walks up with the joystick (A's cutaway outside untouched; B's hides the roof and keeps the upper floor), A removes the stairs with B upstairs (B on the ground at the stairs' foot, on a walkable spot, with "You were helped down — the stairs changed", walks away; A's removal succeeds), a restart with A upstairs resumes A on level 1 at the same spot, zero console errors. Logic: `shared/test/stairsRule.test.ts`, `shared/test/stairsRoute.test.ts`, `server/test/stairs.test.ts`, `client/test/stairsClient.test.ts`. With `BUILD_UPSTAIRS=0` in the environment it runs one check instead: stairs in the staged house are refused with "Stairs are switched off", the clients know the switch (`welcome.upstairs`), everyone stays on the ground. Screenshots with `STAIRS_SHOTS=docs/screenshots/stairs`; `CLIENT_DIST` serves another client build |
| `npm run build && npm run e2e:ladder` | the Loft ladder: own production server (port `LADDER_PORT`, default 2699, fresh temp data dir, `BUILD_RANGE=400`, `DAY_LENGTH_MINUTES=3`, `BUILD_UPSTAIRS` at its default), desktop A + Pixel 7 touch B; A's 4 x 4 m room (upper floor with one tile left out, a house roof) is staged with A's own token; 4 named checks — A places the Loft ladder through the build UI and B sees it, B taps the ladder and climbs (server level 1 at the top spot; A draws B at the upper floor's height within 0.1 m and never below the lower floor during the climb), B climbs down by tapping it (level 0 at its foot), B climbs up again and A removes the ladder (B helped down to its foot with the notice, on a walkable spot; zero console errors). Logic: `shared/test/ladderRule.test.ts`, `shared/test/ladderLinks.test.ts`, `server/test/ladder.test.ts`, `client/test/ladderClient.test.ts`. With `BUILD_UPSTAIRS=0` it runs one check: the ladder is refused with "Ladders are switched off" and everyone stays on the ground. Screenshots with `LADDER_SHOTS=docs/screenshots/ladder` |
| `npm run build && npm run e2e:jump` | jumping: own production server (port `JUMP_PORT`, default 2700, fresh temp data dir, `BUILD_RANGE=400`, `PLAYER_JUMP` at its default), desktop A + Pixel 7 touch B; a table, a built bench and a wall are staged with A's own token, and A's crate is placed in front of wherever A stands; 6 named checks — A presses Space on open ground (a server hop along the facing; B draws A's arc with the jump pose, up from the ground and back), A presses Space facing the crate ~1 m away and lands on it (server y the crate's top, B draws A there) and walks off its edge (back on walkable ground), B double-taps the table (the first tap walks, the second jumps; B on the table) and a single tap afterwards still walks and a tap on the bench still sits, A presses Space facing the wall 0.5 m away and stays on its side, indoors (a walled 4 x 4 m room with a menu board over a table) B double-taps the table and lands on it without the board's menu opening (the deferred indoor use is cancelled), a single tap on the table afterwards keeps B in the room, and A presses Space facing a crate in the room and lands on it, zero console errors. Logic: `shared/test/jump.test.ts`, `shared/test/jumpFixture.test.ts`, `server/test/jump.test.ts`, `client/test/jumpInput.test.ts`. With `PLAYER_JUMP=0` it runs one check: nobody hops on Space or a double-tap. Screenshots with `JUMP_SHOTS=docs/screenshots/jump` |
| `npm run build && npm run e2e:menu` | menu boards and orders: own production server (port `MENU_PORT`, default 2701, fresh temp data dir, `BUILD_RANGE=400`, an `ADMIN_TOKEN` to read the reports), desktop A (the shop's builder) + Pixel 7 touch B (the customer); A's 4 x 4 m room (walls and a doorway, no roof) is staged with A's own token; 6 named checks — A places a menu board on an inside wall through the real build UI (the menu editor: a title and 3 lines, one cup, two parcels, one without a price) and B sees the chalk board, B (touch) outside the doorway taps the board and reads the panel with its footer and an order is refused with "Step inside the shop to order.", B walks in and orders (B's server `held` is the `order_*` item, B's chip names it, A sees B holding it, A's panel tally reads ×1 and A got the note, no item text in A's chat or bubbles), A edits the menu with Edit words and B's order from the old panel is refused with "The menu just changed" and succeeds after reopening (and the 20 s cooldown), inside the shop a click (A) and a tap (B) at the board's pick spot open the menu with nobody jumping or leaving and A orders from the click-opened panel, clicks / taps on the board's drawn face never take anyone outside (each face point's resolution is logged), and a phone double-tap on the board (sent as one: its second touch 400 ms after the first lift by the page's event times, `scripts/lib/phone.mjs` `touchDoubleTap`) opens the menu with its second tap dropped — no walk, no jump, still inside, B reports the menu (the server's report holds the decoded menu) with zero console errors. Logic: `shared/test/menu.test.ts`, `server/test/menu.test.ts`, `server/test/menuOrder.test.ts`, `server/test/menuOrder-live.test.ts` (over a real Colyseus room: one answer per order however many joined, junk payloads, a second room and a room created after disposal). Screenshots with `MENU_SHOTS=docs/screenshots/menu` (then `DAY_LENGTH_MINUTES=4`, an A-frame staged on open land, night shots after the checks) |
| `npm run build && npm run e2e:festive-build` | lights to build, holiday pieces and snowmen (Brief BL): own production server (port `FESTIVE_BUILD_PORT`, default 2706, fresh temp data dir, `FESTIVE_FORCE=on WEATHER_FORCE=clear WEATHER_FORCE_COVER=0 DAY_LENGTH_MINUTES=4`, `BUILD_RANGE=400`, an `ADMIN_TOKEN` for the weather override), desktop A + Pixel 7 touch B; 5 named checks — A builds a wall, festive string lights and a wall lantern through the build UI and B sees them (≥ 10 lit bulbs at night on both); with the period off the wreath and tree leave the palette and a forged wreath is refused `holiday_only` while string lights stay placeable; with cover 0 B's snowman tile is greyed "Needs snow on the ground" and a forged snowman is refused `needs_snow`, with cover 0.6 B places one by tap and A sees it; cover 0 melts it on both within 45 s (`by: 'melt'`), A's pieces untouched; the phone's bulb layer is ≤ 1 draw call and ≤ 512 bulbs, zero console errors. Logic: `shared/test/seasonalPieces.test.ts`, `server/test/seasonalBuild.test.ts`, `client/test/builtBulbs.test.ts`. Screenshots with `FESTIVE_BUILD_SHOTS=docs/screenshots/festive-build` |
| `npm run build && npm run e2e:moderate` | moderating from inside the game (Brief MO): own production server (port `MODERATE_PORT`, default 2709, fresh temp data dir); staged first with no moderators (A registers through the REST API, B and C take guest sessions, B places a sign), then restarted with `MODERATOR_PROFILES=<A>,<C>` (C a guest: not active) and a random `ADMIN_TOKEN`; desktop A, Pixel 7 touch B, desktop C, later A again on a Pixel 7; 5 named checks — only A sees the Moderator row and B's forged `mod` actions (protocol client with B's token) are refused `not_moderator` and change nothing (log lines only, nothing in the audit ring); A mutes B 1 h (B's chat refused with the mute text), lifts it from Settings → Moderation, B chats again; A's "Remove (moderator)" on B's sign removes it for both and B gets the owner notice, the admin audit has it; B reports C with chat evidence and A on a phone closes it with a note (stored `closed` + note); A kicks B (kicked screen, rejoin works), bans B 24 h with a reason (rejoin refused), the token is in no bundle file, page response or WebSocket frame, zero console errors. Logic: `server/test/moderators.test.ts`, `client/test/modStore.test.ts`. Screenshots with `MODERATE_SHOTS=<dir>` |
| `npm run build && npm run e2e:arrival` | a warmer arrival on phones (Brief AR): own production server (port `ARRIVAL_PORT`, default 2712, fresh temp data dir, an `ADMIN_TOKEN`, gatherings at test timings), Pixel 7 guests and a registered desktop page; 5 named checks — a new guest's four hint lines exactly and the card's visitors / online numbers equal to the server's (the profiles the test made; the admin players route); hint and card clear of the joystick, action and jump buttons, camera buttons, toasts, chat preview and nav at 390x844 and 844x390, gone after the first walk; a fresh server says "Quiet today. You might be the first.", the desktop card, and after a gathering is posted the next-gathering line in the viewer's own time zone; a guest's first piece asks for the keep-place note, which shows once after Done, and Make an account opens Settings at Create account, a registered page never sees it; `/api/today` 401 without a session, exactly five keys, rate-limited, zero console errors. Logic: `client/test/arrival.test.ts`, `server/test/today.test.ts`. Screenshots with `ARRIVAL_SHOTS=<dir>`; `ARRIVAL_CLIENT_DIST` (or `CLIENT_DIST`) serves another client build. The suite holds the hint past its 16 s with the debug query `holdControlsHint` (emulated phones are slow here) |
| `npm run build && npm run e2e:jumpbutton` | the jump button on phones (Brief JB): own production server (port `JUMPBUTTON_PORT`, default 2715, fresh temp data dir, `BUILD_RANGE=400`, `PLAYER_JUMP` at its default; a second start with `PLAYER_JUMP=0`), Pixel 7 touch B + desktop A (A's token stages an A-frame menu, a bench and a crate, and whispers to B); 7 named checks — at Pixel 7 portrait and landscape, 390x844 / 844x390, 360x800, 393x851, 412x915, 800x360 and 915x412 the button shows, `elementFromPoint` at its centre is the button, it sits 12 px above the (showing) action button on its column (landscape phone: 12 px left of it, tops level), every pair among it, the action button, each camera button, the bottom nav and the chat preview is at least 8 px apart, and it overlaps no joystick or toast; with a live chat preview (a whisper) the button is still what its centre hits, the preview overlaps none of those or the button, and a tap on the button jumps, the landscape build strip and a peek sheet hide it, the desktop page has none; facing a crate one tap jumps (synced anim `jump`, `jump.jumps` +1) and lands B on its top, on open ground one tap hops forward; no button in build mode, seated, with Settings open, or with `PLAYER_JUMP=0`; Settings → Jump button off hides it, a reload keeps it off, on brings it back; a double-tap on the ground still jumps, zero console errors; with another player 1.3 m away, one finger tap (down, 120 ms, up) on the action button's "Say hi" — placed where the card's Whisper button appears — opens the card and nothing else (chat closed, no whisper target) at 390x844 and 844x390; B made a registered moderator (restart with `MODERATOR_PROFILES`), at 393x851 ten finger taps on A, 1.3 m away, at a point a button of the tall card covers once open, open the card every time and press nothing (no click on a sheet button, no card action on B's socket, anim / view / armed state unchanged), finger taps on the A-frame under its menu sheet's close button leave the sheet open, and a desktop click on B then an immediate click on the card's Wave waves. Logic: `client/test/jumpButton.test.ts`. Screenshots with `JUMPBUTTON_SHOTS=<dir>`; `JUMPBUTTON_CLIENT_DIST` serves another client build |
| `npm run build && npm run e2e:upstairs` | living upstairs: own production server (port `UPSTAIRS_PORT`, default 2698, fresh temp data dir, `BUILD_RANGE=400`, `BUILD_UPSTAIRS` at its default), desktop A + Pixel 7 touch B; a three-storey 6 x 8 m house (flights 0 → 1 and 1 → 2, an open roof floor, a chair on storey 1) is staged with A's own token; 5 named checks — A walks up both flights with the keyboard (server level 2; B draws A at storey 2's height; A's cutaway keeps the floor A stands on), A taps a ground spot from storey 2 and arrives via both flights (server level 0, within 0.6 m), B taps a storey-1 spot from the ground and arrives (server level 1), A sits on the storey-1 chair (B draws A seated within 0.1 m) and stands up on storey 1, zero console errors. Logic: `shared/test/upstairsSeats.test.ts`, `server/test/upstairsSeats.test.ts`, `client/test/levelRoutes.test.ts`. With `BUILD_UPSTAIRS=0` it runs one check: the flights are refused and everyone stays on the ground. Screenshots with `UPSTAIRS_SHOTS=docs/screenshots/stairs` |
| `npm run build && npm run e2e:helpers` | help build my home: own production server (port `HELPERS_PORT`, default 2692); A's flat hut is staged with A's own token on a staging server (`BUILD_RANGE=400`) and made home, then the real server runs 5 named checks — A invites B from the Home panel and B accepts on the invite toast by touch, B places a chair inside and a picture on A's wall and A's card says "Added by B for you", B's roof tile is refused with "Helpers can’t put roofs on…" (ghost, strip, and the server for a forged house roof from B's token), A stops calling it home and removes the wall holding B's picture (both gone on both, B gets the notice), restart keeps the relation and the chair and A (the host) removes it, zero console errors. Logic: `shared/test/helpers.test.ts` (incl. the 500-sequence property test and the 2,000-placement fixture), `server/test/helpers.test.ts`. `HELPERS_CLIENT_DIST` serves another client build |
| `npm run build && npm run e2e:meadow2` | Cove Meadow stage 2 (the entrance): own production server (port `MEADOW2_PORT`, default 2694, fresh temp data dir, `DAY_LENGTH_MINUTES=6` so dusk comes ~3 min in), desktop A (1440x900, mouse) + Pixel 7 touch B; 4 named checks — both clients report the 2 gateposts, 5 lanterns and the same wildflower count in `snapshot().meadow` and the lanterns are dark by day (server clock), A walks the trail by click-to-move from between the gateposts to the meadow's north tip with no server correction while B builds a crate on a flower drift by touch and the flowers under it are hidden on both clients, after dusk the lanterns glow on both, zero console errors. Logic: `shared/test/meadowDecor.test.ts`. `MEADOW2_SHOTS=<dir>` (the review set in `docs/screenshots/meadow/`), `MEADOW2_GRAPHICS`, `MEADOW2_DAY_MINUTES`; `MEADOW2_CLIENT_DIST` serves another client build |
| `npm run build && npm run e2e:helpers2` | helpers stage 2, furnishing a propped house: own production server (port `HELPERS2_PORT`, default 2695); A's 4 x 4 hut on the slope (walls on a stone foundation, four floor tiles, house roof) is staged with A's own token on a staging server and made home, and B is invited and accepts there; then the real server runs 4 named checks — B (Pixel 7, touch) places a bed and a rug on A's floor and A's card says "Added by B for you", A removes the floor tile under the bed (the bed goes on both clients, B gets "… took down a floor that held one of your pieces …"), A uninvites B and removes B's rug (gone on both), zero console errors. Logic: `shared/test/helpers2.test.ts` (incl. the 500-sequence property test and the `directDependents` fixture), `server/test/helpers2.test.ts`. `HELPERS2_CLIENT_DIST` serves another client build |
| `npm run build && npm run e2e:update` | "Elsewhere was updated" (Brief VR): own production server (port `UPDATE_PORT`, default 2716), restarted with `BUILD_ID` to stand in for deploys; desktop A + Pixel 7 B; 6 named checks — the pill within 10 s of a new build, `/api/health` `buildId`; it waits while a panel is open or in build mode; Reload is a real reload and a matching build shows none; a protocol bump simulated at the wire (`page.route` rewrites the join's `protocolVersion`) gives the reload screen and no further join for 20 s; no pill on first load or a same-build reconnect; the top bar one row at nine phone sizes for every set of pills (update on/off × Snow play on/off × asking "Reload anyway"), each with the readings prompt and with a live toast: every pair >= 8 px apart, clear of the wordmark (which yields first), camera buttons, toast area, toasts and the prompt; the label shield covers the pill; (6) a name label with the prompt, a pill or a toast moved over it is hidden, and the place card after a reconnect never shows over the prompt; zero console errors. `UPDATE_SHOTS=docs/screenshots/update` saves a screenshot per viewport. Logic: `client/test/buildInfo.test.ts`, `server/test/buildId.test.ts`. `UPDATE_CLIENT_DIST` serves another client build |
| `npm run build && npm run e2e:tidy` | cycle 08 leftovers (Brief LO): own production server (port `TIDY_PORT`, default 2723, fresh temp data dir, a moderator account via `MODERATOR_PROFILES`); a Pixel 7 page A and a desktop page B; 4 named checks — no visible name label intersects the readings prompt (`data-label-shield`) and B's label is back within 1 s of "No thanks"; a second finger's tap on Wave while A's card of B opens (100 / 200 / 300 ms after the first lift, and with animations slowed tenfold through CDP), every pointer's down / up / click logged, the first finger's click never reaches the card, the card's entry animation ≤ 150 ms, a tap 200 ms after it settles waves; the finger that opened the card presses nothing on it (6 taps); zero console errors. Logic: `client/test/labelShield.test.ts`. `TIDY_CLIENT_DIST` serves another client build |
| `npm run build -w shared && npm run perf:baseline` | rendering baseline for player building (test tooling, counts only): tsx server (`PERF_SERVER_PORT`, default 2672, fresh temp data dir) + Vite dev client (`PERF_VITE_PORT`, default 2673), 2,000 pieces seeded through the real server path, `snapshot().buildRender` (all / visible) and the whole frame in three fixed views (default spawn, `?cam=town_square`, an empty corner); writes `docs/perf/baseline.json` and exits ≠ 0 if visible build triangles or whole-frame calls rise more than 10% over the committed file. `--write` replaces the reference, `--no-compare`, `--views a,b`, `--pieces N`. In `e2e:all` only as the opt-in `--only perf` |
| `node scripts/smoke-two-clients.mjs [url]` | two browsers join and see each other move |
| `npx tsx --conditions=source scripts/server-integration.mjs [url] --save f.json` then restart the server and `... --verify-restart f.json` | multi-client protocol test (chat, seats, bell, fountain, portal, Gazette, persistence); see the script header for the server env it expects |
| `node scripts/e2e-player.mjs` | movement, camera, click/tap-to-move, collision, remote smoothness, server restart reconnection, touch controls (spawns its own server on `E2E_SERVER_PORT`, default 2604, and a Vite dev client on `E2E_VITE_PORT`, default 5184; `E2E_CLIENT_DIST=client/dist` serves the production build from that server instead of Vite) |
| `E2E_ADMIN_TOKEN=... node scripts/e2e-ui.mjs [url]` | full UI flow incl. panels, settings persistence, mute/block, mailbox, items, register/login, Gazette (~12-15 min) |
| `npx tsx --conditions=source scripts/load-clients.mts --clients 40 --server <url> [--tokens <file>]` | headless protocol clients random-walking (load test tool). Bots join with guest tokens through the server's normal limits (`scripts/lib/guestTokens.mjs`, no bypass, no trusted address): first run against a fresh server creates guests at the server's guest rate (about 1 per 5 s after the first 10); later runs reuse them (cache `--tokens`, default `e2e-results/guest-tokens-<host>-<port>.json`, checked with `GET /api/profile`). Every 429 (guest, profile check, matchmake) is waited out for the server's `Retry-After` and counted in the output (`limits`) |

**Upgrading Colyseus:** the matchmake rate limit wraps the request listener Colyseus installs on its HTTP server (`server/src/http/addressLimits.ts`), which depends on Colyseus internals. After changing the `@colyseus/core` version, re-run `npx vitest run server/test/joinLimits.test.ts` and, when it passes, add the new version to `MATCHMAKE_GUARD_CHECKED` in that file (the test fails until you do). At start the server logs `[address] matchmake guard installed (wrapped N)`; N = 0 logs an error: matchmaking is then not rate-limited.

Browser scripts need Playwright with Chromium available to `require('playwright')`.

Every production-server suite starts its server through `scripts/lib/server.mjs` (fresh temp data
dir, random `SESSION_SECRET`, waits for `/api/health`, stops it on exit or Ctrl-C). If a suite was
killed uncleanly and left its server running, the next start on that port stops that stale server
(it is recorded in `<tmp>/elsewhere-e2e-servers/<port>.json`) and says so; anything else holding the
port fails at once with a message naming it. A temp data dir a script makes for itself (every
suite's fresh data dir, `perf:baseline`'s, combined's legacy copy, the fixture re-record's reports;
`scripts/lib/tempdir.mjs`) is removed when the script ends, whether it passed, failed or was stopped
with Ctrl-C; a dir you pass in (`DATA_DIR`, a suite's `*_DATA_DIR`) is never removed, and
`E2E_KEEP_DATA=1` keeps the made ones too (each is printed) for looking into a failed run. Only a
SIGKILL leaves one behind. With `E2E_RESULT=<file>` any suite also writes
`{ suite, ok, ms, checks: [{ name, ok, ms, detail }], consoleErrors }` (its console output is unchanged).
Every `*_SHOTS` variable takes a directory, or `0` / `false` / `off` for no screenshots (an empty
value means the suite's default: none, or `docs/screenshots/<suite>/` for acceptance, combined,
phone and camera).

| Suite | Port variable | Default port |
|---|---|---|
| `e2e:acceptance` | `ACCEPT_PORT` | 2620 |
| `e2e:interiors` | `INT_PORT` | 2631 |
| `e2e:activities` | `ACT_PORT` | 2633 |
| `e2e:build` | `BUILD_PORT` | 2634 |
| `e2e:build2` | `BUILD2_PORT` | 2635 |
| `e2e:roofs` | `ROOFS_PORT` | 2674 |
| `e2e:terrain` | `TERRAIN_PORT` | 2676 |
| `e2e:drag` | `DRAG_PORT` | 2677 |
| `e2e:homedoor` | `HOMEDOOR_PORT` | 2678 |
| `e2e:meadow` | `MEADOW_PORT` | 2691 |
| `e2e:helpers` | `HELPERS_PORT` | 2692 |
| `e2e:helpers2` | `HELPERS2_PORT` | 2695 |
| `e2e:glaze` | `GLAZE_PORT` | 2696 |
| `e2e:stairs` | `STAIRS_PORT` | 2697 |
| `e2e:ladder` | `LADDER_PORT` | 2699 |
| `e2e:menu` | `MENU_PORT` | 2701 |
| `e2e:roomdrag` | `ROOMDRAG_PORT` | 2693 |
| `e2e:meadow2` | `MEADOW2_PORT` | 2694 |
| `e2e:combined` | `COMB_PORT` | 2636 (+1 for the legacy-data check) |
| `e2e:built-interiors` | `BINT_PORT` | 2641 |
| `e2e:phone` | `PHONE_PORT` | 2642 |
| `e2e:blank` | `BLANK_PORT` | 2702 |
| `e2e:doors` | `DOORS_PORT` | 2643 |
| `e2e:camera` | `CAMERA_PORT` | 2644 |
| `e2e:homes` | `HOMES_PORT` | 2671 |
| `e2e:posthouse` | `POSTHOUSE_PORT` | 2675 |
| `perf:baseline` | `PERF_SERVER_PORT` / `PERF_VITE_PORT` | 2672 / 2673 |
| `e2e-player` | `E2E_SERVER_PORT` / `E2E_VITE_PORT` | 2604 / 5184 |

Harness before / after (cycle 01): six production-server suites each carried their own server
spawn/stop code (6 implementations, 28-32 lines each, 178 lines in all; `e2e:build` and `e2e:build2`
both defaulted to port 2634); now one `scripts/lib/server.mjs` and a 3-10 line wrapper per suite
(`e2e-player` keeps its own: it runs a `tsx` dev server and Vite, not the production build). Wall-clock
of the six run one after another, measured on a 4-core machine that was busy with two other workers'
browser runs and rebuilds (load 6-9), so neither number is a quiet-machine figure: by hand with the old
scripts 102 min 29 s (acceptance 12:27, interiors 3:26, build 13:29, build2 32:24, activities 19:39,
combined 21:04); through `e2e:all` 125 min 50 s. Check-name lists per suite are identical before and after.
On a quiet 4-core machine (cycle 01 QA, ten suites incl. roofs, built-interiors, phone and camera) one
`e2e:all` pass takes 131-139 min.

### Test render profile and timings

Headless Chromium has no GPU here: WebGL is rasterised by SwiftShader on **one thread per browser
process** (`swsf-queue` sits at 100% while the other cores idle), and every suite drives two real
clients, so a suite's wall-clock follows the frame time (the in-app meter read p50 430-540 ms before).
Every suite therefore launches Chromium through `scripts/lib/gfx.mjs`:

- **One browser process per client** (`E2E_BROWSERS=split`, the default): the two clients' frames
  render in parallel instead of taking turns. Contexts were already isolated (storage, viewport,
  touch); `E2E_BROWSERS=shared` puts them back in one browser.
- **`?gfx=test`** (`E2E_GFX=test`, the default) on every game page the suite opens
  (`client/src/game/gfxProfile.ts`): no shadow-map pass, no MSAA, no vignette overlay, the game canvas
  and the character preview drawn at a 0.25 pixel ratio (`&gfxScale=0.5` picks another, 0.25-2). It is
  cosmetic only: the graphics setting, scene content (every mesh and instance, decoration density,
  terrain resolution, lamp lights), CSS layout and viewport, input, picking, camera and cutaway / fade
  state are what the player's setting gives; `snapshot().gfx` reports what the renderer runs with.
  Without the parameter nothing changes for players. `E2E_GFX=full` runs the pages exactly as players
  get them; a suite whose screenshots go into `docs/` (acceptance, combined, phone, camera and homes
  standalone, or any `*_SHOTS` under `docs/`) runs full quality unless `E2E_GFX` says otherwise.
- No exemptions were needed among the `e2e:all` checks: none reads pixels. The built-interiors
  draw-call check and the roofs triangle count read `snapshot().buildRender` (the build layer's
  non-empty instanced meshes and their geometry, independent of shadows and resolution), and the phone
  layout checks measure CSS rects at the unchanged viewport. `perf:baseline` (whole-frame calls and
  triangles in fixed views) does not use the profile: it launches its own browser on the dev client.
- Each result file gets `gfx` and `frames` (the frame meter's p50 / p95 per client, sampled every
  15 s); the `e2e:all` table shows the p50 per client.

`--jobs N` runs N suites at a time (each has its own port, data dir and result file; e2e:all refuses
two suites on one port). The default stays 1; `--jobs 2` is the recommended way to run a full pass on a
4-core machine (measured below).

| Suite | Before: time (cycle 02 QA, 7ea9bbf) | After: time (`?gfx=test`, split) | Frame p50 A / B, after (ms) |
|---|---|---|---|
| acceptance | 12m 09s | 3m 49s | 71 / 54 |
| interiors | 3m 22s (3m 58s this session, p50 477 / 467) | 1m 07s | 67 / 47 |
| activities | 16m 41s | 6m 02s * | 73 / 47 |
| build | 11m 12s (12m 05s this session, p50 428 / 429) | 2m 54s | 87 / 46 |
| build2 | 23m 59s | 5m 08s | 96 / 44 |
| roofs | 22m 42s | 7m 41s | 55 / 45 |
| combined | 14m 19s | 4m 09s | 81 / 52 |
| built-interiors | 17m 22s | 4m 21s | 95 / 52 |
| phone | 17m 45s | 3m 45s | 72 / 55 |
| camera | 9m 50s | 3m 19s | 71 / 50 |
| homes | 15m 28s | 3m 46s | 97 / 58 (C 69) |
| **total** | **164m 49s** | **46m 01s** | |

Neither column is a quiet-machine figure: the "before" times come from the cycle 02 QA runs of the
same commit, the "after" pass ran on the same 4-core machine while other workers ran builds, vitest
and their own browsers (load 4-8). (*) activities includes check 11's 2-minute timeout: the faster
frames exposed a client bug (after a server restart longer than ~1.5 s the health probe kept
re-arming the rejoin timer, so the client never rejoined; fixed in `client/src/net/connection.ts`,
`client/test/netRejoin.test.ts`); with the fix activities takes 4m 03s-4m 06s (three runs) and check
11 about 4 s instead of 10-13 s.

`--jobs 2` (all eleven suites, the rejoin fix in, `COMB_LEGACY_DATA_DIR` set so combined runs its 10th
check): **133/133 green in 27m 09s** wall-clock (53m 26s of suite time; each suite 10-35% slower than
alone, frame p50 A 80-132 / B 53-72 ms), i.e. five to six overlapping suite pairs with no new
failure. That is one full pass, not three, so the default is left at 1. `E2E_GFX=full` still works
(one browser per client): on the cycle 02 tree build2 went 16/16 in 14m 37s at full quality (vs 5m 08s
with `?gfx=test`); on the cycle 03 tree roofs 14/14 in 12m 58s (frame p50 A 214 / B 101 ms) and build2
13/16 in 11m 47s (check 11 still expects trees to be unclearable; check 8 aimed the table ghost one cell
off inside the house and check 10 follows from it: fixed in cycle 03 QA, below). The
cycle 03 suites (`posthouse`, `terrain`) launch through `scripts/lib/gfx.mjs` too.

**Cycle 03 combined tree (cycle 03 QA).** `npm run e2e:all --jobs 2` with all thirteen suites and
`COMB_LEGACY_DATA_DIR` (a DB made by 7ea9bbf's server): **140/140 green in 28m 36s** wall-clock (54m 58s of
suite time) on an otherwise idle 4-core machine: acceptance 17/17 4m 21s, interiors 9/9 1m 20s, activities
12/12 4m 25s, build 11/11 3m 14s, build2 16/16 6m 11s, roofs 14/14 8m 23s, combined 10/10 4m 39s,
built-interiors 15/15 5m 03s, phone 11/11 4m 05s, camera 9/9 3m 26s, homes 9/9 4m 42s, posthouse 5/5
2m 16s, terrain 7/7 2m 53s (frame p50 A 64-107 / B 46-58 ms). No failure appeared only at `--jobs 2` (the
same tree's suites run one at a time and three times over for build, build2 and phone were green too), and
no 429: each suite has its own server, so the guest-session bucket (10 per IP) is per suite. Two full
`--jobs 2` passes (cycles 02 and 03) have now been green; the default stays 1 until someone changes it on
purpose. At full quality (`E2E_GFX=full`): terrain 7/7 in 5m 01s, build2 16/16 in 13m 09s.

**Cycle 04 tree (cycle 04 QA).** Fifteen suites (with `drag` and `homedoor`), `--jobs 2`,
`COMB_LEGACY_DATA_DIR`: **164/164 green in 30m 37s** wall-clock (59m 37s of suite time): acceptance 17/17
4m 57s, interiors 9/9 1m 10s, activities 12/12 4m 03s, build 11/11 3m 14s, build2 16/16 6m 00s, roofs 14/14
8m 26s, combined 10/10 4m 33s, built-interiors 15/15 5m 12s, phone 11/11 3m 59s, camera 9/9 3m 37s, homes 9/9
4m 32s, posthouse 5/5 2m 13s, terrain 7/7 3m 09s, drag 5/5 2m 34s, homedoor 5/5 1m 58s (other agents' builds
ran on the machine part of the time). At full quality: drag 5/5 in 4m 28s, homedoor 5/5 in 1m 55s.

**Cycle 05 tree (cycle 05 QA).** Eighteen suites (with `meadow`, `roomdrag`, `helpers`), `--jobs 2`,
`COMB_LEGACY_DATA_DIR` (a DB made by 9b9fe42's server): **168/168 green in 37m 26s** wall-clock (74m 13s of
suite time): acceptance 17/17 5m 01s, interiors 9/9 1m 15s, activities 12/12 3m 54s, build 11/11 3m 20s, build2
16/16 6m 13s, roofs 15/15 9m 44s, combined 10/10 4m 56s, built-interiors 15/15 5m 43s, phone 11/11 4m 41s, camera
9/9 3m 46s, homes 9/9 5m 09s, posthouse 5/5 2m 25s, terrain 7/7 3m 10s, drag 5/5 2m 47s, homedoor 5/5 1m 58s,
meadow 4/4 3m 44s, roomdrag 3/3 3m 48s, helpers 5/5 2m 38s. The pass before it was 167/168 (homes check 7 aimed
a floor tile under the phone's joystick; the suite now picks the nearest spot on screen, then 3/3 alone). At full
quality: meadow 4/4 in 4m 23s, roomdrag 3/3 in 5m 09s, roofs 15/15 in 13m 47s.

**Cycle 06 tree, first half (S0, LL, M2, SE merged; QA).** Nineteen suites (with `meadow2`), `--jobs 2`, no
legacy data dir (combined 9/9): **171/171 green in 58m 55s** wall-clock (117m 47s of suite time) while three
builders shared the 4-core machine (load average 25-29): acceptance 17/17 5m 01s, interiors 9/9 1m 24s,
activities 12/12 4m 46s, build 11/11 5m 35s, build2 16/16 10m 12s, roofs 15/15 13m 16s, combined 9/9 7m 13s,
built-interiors 15/15 8m 18s, phone 11/11 6m 58s, camera 9/9 5m 10s, homes 9/9 9m 45s, posthouse 5/5 3m 17s,
terrain 7/7 5m 21s, drag 5/5 5m 23s, homedoor 5/5 3m 12s, meadow 4/4 5m 57s, roomdrag 3/3 6m 13s, helpers 5/5
5m 57s, meadow2 4/4 4m 47s (and 4/4 again alone in 3m 25s). (The cycle 05 line above first said 187/187; its
per-suite rows add up to 168, corrected in cycle 06 QA.) `e2e-player` (opt-in) is 14/14 at load average ~5, but under load average 10-13 about one
run in three fails one timing check (the remote client renders at 3 fps); the cycle 05 tree fails the same way
under the same load. The 40-client load test (flag off) gives 0-18 corrections under that load, the cycle 05
tree 0-36, so it is the machine, not the stairs engine.

**Cycle 06 tree, final (all seven briefs: S0, LL, M2, SE, H2, GZ, ST; QA).** Twenty-two suites (with `meadow2`,
`helpers2`, `glaze`, `stairs`), `--jobs 2`, a quiet 4-core machine, no legacy data dir (combined 9/9):
**183/183 green in 47m 05s** wall-clock (91m 52s of suite time) with the defaults (stairs on): acceptance
17/17 4m 06s, interiors 9/9 1m 11s, activities 12/12 4m 12s, build 11/11 3m 28s, build2 16/16 6m 17s, roofs
15/15 9m 15s, combined 9/9 4m 45s, built-interiors 15/15 5m 27s, phone 11/11 4m 34s, camera 9/9 3m 41s, homes
9/9 4m 48s, posthouse 5/5 2m 23s, terrain 7/7 3m 21s, drag 5/5 2m 45s, homedoor 5/5 1m 55s, meadow 4/4 4m 00s,
roomdrag 3/3 3m 58s, helpers 5/5 2m 55s, meadow2 4/4 3m 24s, helpers2 4/4 3m 43s, glaze 3/3 5m 28s, stairs 5/5
6m 12s. With `BUILD_UPSTAIRS=0`: **179/179 in 46m 30s** (89m 23s of suite time; `e2e:stairs` runs its one
switched-off check, 1/1, instead of five; every other suite as above). `e2e:stairs` alone 3/3 in a row
(2m 48s-3m 11s); `e2e-player` 14/14 (stairs on); the 40-client load test 0 corrections in three runs with
the stairs on and three with them off; `e2e:combined` with a data dir written by the cycle 05 server
10/10.

**Cycle 07 tree (MF, LD, LU, JP, ML, phone blank-screen fix, indoor clicks, MN; QA).** Twenty-seven suites,
`--jobs 2`, a quiet 4-core machine. On the merged tip as delivered (463b8e1): 206/214 (build 9/11,
helpers2 1/4, glaze 2/3 — the e2e helpers' tap-to-move hops were stuck inside rooms by the new indoor-click
rule — plus two of QA's new checks while they were being written). After the QA script fixes:
**209/214 in 55m 45s** wall-clock (108m 54s of suite time): every suite green but `helpers2` 1/4 and
`ladder` 2/4, both from the same product defect (a tap inside a house standing on a foundation walks to
the wrong spot; see Not verified). Alone: `ladder` 4/4 in 5 of 7 runs, `helpers2` 1/4 in every run (with
the pre-indoor-click client, c6f2074, 4/4), `upstairs` 5/5 in 13 of 13 runs after the check 4 fix,
`meadow2` 4/4 in 5 of 5 (no server corrections), `menu` 6/6 in 5 of 5, `jump` 6/6 in 5 of 5. With
`BUILD_UPSTAIRS=0`: stairs, ladder and upstairs run their one switched-off check (1/1 each), jump 6/6,
menu 6/6. With `PLAYER_JUMP=0`: jump runs its one check (1/1); menu 6/6, upstairs, ladder, stairs,
built-interiors, interiors, posthouse and homedoor all green. `npm test` 1,233 passed (3 skipped);
`perf:baseline` within 0.4% of the committed reference in all four views; the 40-client load test 0
corrections in three runs with the switches on and three with both off; `e2e:combined` with a data dir
written by the cycle 06 server (ea6baa8: 34 pieces, a guest) 10/10, and the current server boots on a copy
of it with every piece loaded.

### If the screen goes blank on a phone

The page should never go blank any more: a render error anywhere shows an error screen with the
short error text, "Try again" and "Reload the page"; the 3D views are guarded on their own (a WebGL
context that cannot be created, a lost context that does not come back, a shader that fails to
compile). The avatar maker then shows a flat preview in your colours with "Try 3D again", and you can
still continue into the world. Uncaught errors while the game keeps running show as a small line at
the bottom of the screen. Nothing is sent anywhere: **read the error line off the phone and send it
to us**, with the phone model and browser. On phones the world's 3D view now starts only after
onboarding (one WebGL context at a time). `npm run e2e:blank` checks all of this on phone emulation;
it cannot reproduce a real phone's GPU or driver.

### Graphics modes (High / Phone / Safe)

The world's 3D view runs in one of three graphics modes, chosen on the device at startup
(client only, `client/src/game/gfxTier.ts`; Settings → Display → **Graphics mode**: Auto / High /
Phone / Safe, next to the Low / Medium / High quality setting, which still applies):

| Mode | Who gets it | What it does |
|---|---|---|
| High | desktops and tablets (Auto) | exactly what the game always did: the quality setting alone decides |
| Phone | phones (Auto: touch-first, short side ≤ 600 CSS px); desktops after a graphics fault at High | the quality setting, but canvas pixel ratio ≤ 2 and ≤ 2.5 MP, shadow map ≤ 512, no MSAA, no vignette, `powerPreference: 'default'`; waits until the avatar maker's WebGL context is released (+400 ms) before creating the world's; in the world the page keeps that one context: player cards show the flat portrait, and Edit character has no preview canvas (the sheet opens at peek height and your own character in the world wears the draft look until Save; Cancel restores it; the sheet's own ↺ ↻ turn the view, as the HUD's camera buttons hide while a sheet is open) |
| Safe | after a graphics fault at Phone (one step lower each time: High → Phone → Safe), or chosen | pixel ratio 1, no shadows, no MSAA, the Low scene (no lamp point lights, low-detail characters), `failIfMajorPerformanceCaveat: false`; avatar previews in the world are flat (one WebGL context on the page) |

**Step-down.** If the world's context is lost and does not come back, cannot be created, or the
scene fails, the mode drops one step (High → Phone → Safe), is remembered (localStorage), and "Try
again" starts the 3D view in the lower mode — never sooner than 1.5 s after the loss. If even Safe
cannot start, the error screen says so plainly: reload the page, and if it still fails close other
browser tabs and apps.

**The step-down does not last for ever.**
- *Trouble the page survives* (a lost context that came back, a shader error) lowers only the next
  visit (so a tab killed by it starts lower) and is forgotten after 45 s of healthy rendering; the
  visit after that tries the device's own mode again.
- *A real fault* lowers the mode for 7 days or 5 healthy sessions at the lower mode, whichever comes
  first. The next visit after that retries one mode higher, once. If the retry renders healthily for
  45 s the step-down is lifted (one step per retry); if it faults, or its tab never reaches 45 s
  healthy (closed or crashed), the mode goes back down and the wait doubles: 14, 28, then 56 days at
  most (10, 20, 40 sessions), so a device that truly cannot run a mode is not made to crash on
  every visit. Why these numbers: a week is long enough that a phone which crashed with 97 tabs open
  is not retried during the same busy spell, short enough that a one-off driver hiccup costs little;
  doubling to eight weeks bounds a hopeless retry to about six a year.
- While stepped down, a small notice shows once per page under the top bar ("Running in simpler
  graphics after a problem. Change in Settings.", closes by itself after 20 s, never with the error
  screen); its Settings button opens Settings → Display.
- Picking any mode in Settings → Display → Graphics mode, including the one already selected,
  clears all of this and restarts the 3D view at the mode it now resolves to.

**What the error screen reports.** Under the log lines, in small type for a screenshot: the mode
and why (auto / chosen / stepped-down), the device pixel ratio → the one used, the canvas size in
device pixels, WebGL1/2, the GPU renderer string (`UNMASKED_RENDERER_WEBGL`), `MAX_TEXTURE_SIZE`,
shadow map size and MSAA, shader errors with whether a `webglcontextlost` event came before the
first one and whether the context was already lost then (a lost context makes the driver return "no
info log"), and the `statusMessage` of the context-lost / creation-error events. The same lines are
kept with the error in the local client error report. Device facts only; nothing is sent unless you choose
Send this reading (below).
Headless checks: `e2e:blank` checks 7–10 (Chromium SwiftShader only, not a real phone GPU).

### Phone readings (opt-in performance reports)

Cycle 08, Brief PR. A player may send **one performance reading** to the game's own server, so the people
who run Elsewhere can see how it runs on real phones. It is opt-in, anonymous and never automatic.

- **Settings → Display → Send this reading** (under the Performance line) opens a preview that lists
  every field with the value that will be sent, then an **unticked** box "Include my graphics chip name
  (…)" (hidden when the browser gives no name), then **Send** / **Cancel**. Only Send sends. After
  sending: "Thank you — reading sent."
- **On a phone only** (never on a desktop), after about five minutes of play in the page (the game
  showing, the tab visible) and a full frame-meter window (300 frames), one quiet note asks: "Help
  make Elsewhere smoother on phones like yours? Send one reading." — **Show me** (opens the preview in
  Settings) / **No thanks**. It is a compact card at the top-left under the brand, clear of the screen
  centre (where your character stands), the touch controls, camera buttons and bottom nav; it ignores
  presses in its first 600 ms (a touch already on the screen cannot answer it). It waits while building,
  while a panel is open, while the helper invite, the letter note or a chat line peeking at the top-left
  shows, and behind the other new prompts (one prompt at a time, `client/src/ui/promptSlot.ts`). Left
  unanswered it closes by itself after 30 s; that is not "No thanks": it may be offered once more in a
  later visit, never a third time. Either button is a final answer. The browser key
  `elsewhere.perfPrompt.v1` records each offer when it is **shown** (`offered:<n>:<ms>`, so a crash or
  reload counts) and the answer (`answered:<ms>`); where the browser's storage does not work it never asks.
- **Preview text (exact).** Title "Send one performance reading?"; body "This helps make Elsewhere run
  better on devices like yours. It sends the numbers below once, with nothing that says who you are. It is
  kept on the game's own server for up to 90 days and read only by the people who run Elsewhere. Nothing
  is sent to anyone else."
- **Fields** (exactly `PerfReadingPayload`, `shared/src/perfReading.ts`): frames per second, typical
  and slow (95th percentile) frame time, frames measured, draw calls, triangles (from the frame meter);
  graphics mode and why (auto / chosen / stepped-down), quality (Low / Medium / High); pixel ratio used
  and the device's, drawing size in device pixels, screen size in CSS pixels rounded to 10; phone or
  desktop; browser family and major version (parsed on the device; the user-agent string is never
  sent); WebGL 1 or 2, MSAA on / off, shadow map size; what was falling on screen while the frames were
  measured (`precip`: `none`, `snow` or `rain`; Brief RA — the admin summary groups by it too); the graphics chip name **only if ticked**
  (≤ 120 characters). The values are read from the existing collectors (`perf.ts`, `gfxTier.ts`,
  `gfxDiagnostics.ts`).
- **What the server keeps.** The reading plus the hour it arrived (rounded down) and the game version.
  Never a profile id, session, account name, IP address, user agent or exact time. Stored in
  `world_kv` (`perf:readings:<n>`, 20 buckets × 100, the oldest bucket overwritten when full, so the
  last 1,901–2,000 readings); readings older than **90 days** are dropped on every write and read. No
  external or paid service is involved.
- **Limits.** `POST /api/perf-reading` needs a session (401), the per-IP `rest` limit, a body of at most
  2 KB (413), a valid reading (400: unknown keys dropped, numbers clamped, enums checked), and daily caps
  counted in memory only (forgotten at restart): 3 per profile per UTC day and 300 in all per UTC day
  (429 with `Retry-After` to the next UTC day; the preview says "You have sent three readings today…").
  `PERF_READINGS_ENABLED=0` switches it all off (the route answers 404, the button and the note never show).
- **Reading them (owner).** Never shown in any client:

  ```sh
  # readings (newest first) + count and median fps / p95 ms / draw calls by device × tier × browser × precip
  curl -H "Authorization: Bearer $ADMIN_TOKEN" "https://<your-app>/api/admin/perf?since=0&limit=500"
  # wipe every stored reading
  curl -X DELETE -H "Authorization: Bearer $ADMIN_TOKEN" "https://<your-app>/api/admin/perf"
  ```

  `since` = epoch ms (readings from that hour on), `limit` ≤ 2000. Without `ADMIN_TOKEN` both answer 404.
- **What browsers give.** Observed here (headless Chromium with SwiftShader, desktop and Pixel 7
  emulation): the chip name comes through `WEBGL_debug_renderer_info` as
  "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) …), SwiftShader driver)" — a software
  renderer, not a phone GPU. **Not verified:** what Chrome on a real Android phone reports (expected:
  the GPU model, e.g. an Adreno or Mali name), Firefox (documented to return a generalized renderer
  string), and Safari / WebKit (documented to report a generic "Apple GPU" and coarser timers) — no
  real phone and no WebKit browser were available. Frame times are `performance.now()` deltas wherever
  they come from. Tests: `shared/test/perfReading.test.ts`, `client/test/perfReport.test.ts`,
  `server/test/perfReadings.test.ts`, `npm run e2e:readings` (port 2710, six checks; check 6 is the second offer over two visits and no third).

## Controls

| Input | Action |
|---|---|
| WASD / arrow keys | walk (camera-relative); hold Shift to run (inverted by the "run by default" setting) |
| Click / tap the ground | walk there (pathfinding) |
| Click / tap an object or player | walk to it and use it / open the player card |
| Click / tap a building's roof (from outside) | walk to its door and stop outside it, facing it, where the door prompt shows (town buildings and built roofed rooms: 0.8 m out from the doorway); a click on open ground past the roof still walks there |
| E | interact with the highlighted object |
| Space | jump (a short hop forward; onto a crate, chest, barrel, table, desk, counter or dresser in front of you); while seated, stand up. Not while building |
| G | wave |
| E / action button at the snow yeti | wave at the [snow yeti](#the-snow-yeti) when it is within 10 m and you are both outdoors ("Wave · Snow yeti"; a thing or a person next to you wins the prompt). A tap or click on the yeti waves from up to 10 m; from farther away you walk to 6 m short of it first |
| F | throw a snowball (only with [Snow play](#snow-play) on, while snow lies, at someone within 12 m who has it on too): at the nearest such person in front of you, else the nearest. The server decides the throw |
| Double-tap the ground (touch) | jump toward the tapped point (onto a table, crate… there if it is within reach). The first tap still walks at once; a tap on a person, a thing or a seat is never part of a double-tap; not in build mode |
| Jump button (touch) | the small round ↑ button just above where the round action button appears (on a landscape phone just left of it, tops level, clear of the camera buttons and the bottom nav; the same spot whether or not that button is showing): one tap hops forward the way you face, exactly like Space (onto a crate, table, counter…). Not in build mode, while seated, while a panel or the player menu is open, or when the server has jumping off (`PLAYER_JUMP=0`). While it shows in portrait, the chat preview line sits just above it instead of over it |
| Snowball button (touch) | a small round button 12 px left of the jump button's spot (portrait: bottoms level; landscape phone: tops level), in its own fixed slot whether or not the jump or action button shows. Shows only with [Snow play](#snow-play) on, snow lying and someone who also plays within 12 m; one tap throws, as F does. Not in build mode, while seated, or with a panel or the player menu open |
| Enter | open chat |
| Esc | close panel, cancel path, recenter camera |
| [ / ] (or Q / R) | turn the view 90 degrees left / right (eased). [ / ] work everywhere; in build mode R turns the piece instead, so use [ / ] or Q there. The ↺ ↻ buttons at the right edge do the same (always shown; on a computer only these two, on a touch screen with zoom) |
| Right- or middle-button drag on the world | turn the view with the drag; on release it settles on the nearest of the four sides (the browser menu is held back only while dragging on the canvas) |
| + / -, mouse wheel, pinch | zoom |
| C | recenter camera |
| Drag on the world | pan the camera |
| First-visit hint | once per browser, from 1.6 s after you arrive, until your first walk, its ✕ or 16 s (hidden while building). Touch screens: "Tap the ground to walk", "Tap a thing or a person to use it", "Double-tap or tap ⤒ to jump" (the ⤒ part only while the jump button shows; no jump line when the server has jumping off), "Pinch to zoom"; a computer keeps the keys list. Under it, the **On the island today** card (see [Arriving](#arriving)) |
| Touch | virtual joystick, round interact button, on-screen turn/zoom buttons; pinch to zoom, twist two fingers to turn the view (a gesture is either a pinch or a twist, decided by its larger motion; a twist settles on the nearest side) |
| Drag the character preview | rotate it (customization screen) |
| Click / tap a keeper, or E near their counter | talk to the keeper: a short line about the island today + the building's menu (order a drink, today's curiosities, the poll, the town project) |
| Piano panel | click / tap the keys; on a keyboard the Z…M row plays the low octave and Q…I the high one (movement keys are paused while the piano is open) |
| Sip chip (bottom of the screen) | sip the drink in your hand (hidden while the build dock is open; your drink stays in hand) |
| B / Build button | enter / leave build mode (the build dock replaces the bottom nav) |
| Build mode: mouse | hover aims the ghost (green = fits, red + reason = refused), click places; pointing at the top of your wall puts the next storey or a roof there. **Line / Area** (the Single · Line · Area toggle in the dock): press-drag on the ground plans a run of walls / fences or a rectangle of floors / rugs, release builds it; right / middle drag pans the view instead (Single: left drag pans, right / middle drag turns it, as always) |
| Build mode: keys | R (Shift+R) turn the piece (house roof: turn the ridge), Enter place the ghost (it does not open the chat while building), PgUp / PgDn storey up / down (locks it), N next segment of the run, X / Delete remove tool, Ctrl/Cmd+Z undo your last piece (a whole drag is one undo), Esc drop a drag being planned or stop one going in / cancel a two-corner roof / done, B done; E does nothing; WASD still walks |
| Build mode: touch | tap the ground to aim, then the Place button; Rotate / Remove / Undo / Done buttons; the joystick still walks (the round action button is hidden: no interacting while building, as E on a keyboard). **Landscape phone:** a slim strip at the bottom — the chosen piece as a chip (tap it to open the palette over the strip; choosing a piece closes it again), Rotate, Undo, Place, Done, and ··· for the storey control, Next, Remove / Report, Clear and Unstuck; the camera moves the view up so you and your build sit above the strip. Portrait keeps the full dock. **Line / Area** (toggle in the dock; in the strip under ···): drag one finger along the ground to plan the run / rectangle, then tap Place; two fingers pan (and spread to zoom); a tap on a red cell says why |
| Build mode: Room | **Room** (the fourth button of the drag toggle; landscape strip: under ···) with a wall, window wall or fence chosen: press-drag (touch: drag, then Place) from one corner to the other and the whole room is planned — walls round the outline, corners once, one doorway (a fence pen: a gate) on the side nearest you; R / Rotate moves the doorway to the next side, also while the plan waits for Place. Floor tiles come inside when any wall would stand propped on the slope, or when the **Floors** checkbox is on. Every piece is an ordinary placement through the same paced queue (walls first, floors last, each re-checked as it goes); one Undo takes the whole room. The toggle shows only for pieces that drag (walls, fences, floors, rugs…; a sign or the roof tool goes one at a time), the Floors checkbox only for walls, window walls and fences, and while a drag mode is on the dock leaves out Next (N still works). At most 16 pieces: a 4 x 4 m room with floors is 12, a 6 x 4 m one 16; bigger says "Too big for one drag — 6 x 4 m at most with floors" and builds nothing |
| Build mode: Floor this room | standing in a room of your own walls on the ground storey with floor tiles missing (a propped house built without floors walks on the bare slope), the status line offers **Floor this room**: one click / tap places the missing tiles at the house's level through the same queue (one Undo). Not offered in a room partly made of someone else's walls, or once the floor is full |
| Activity sheets on a phone | the piano, keepers, the poll, the curiosity table and the boards open as a short "peek" sheet and the camera frames you and the thing you use above it; drag the handle (or tap it) for the full sheet and back, drag it down from the peek or tap ✕ to close; starting to type (notice, guest book) opens the full sheet |
| Remove tool | click / tap one of your pieces, or one a helper added for you → Remove (a piece holding up more of yours goes last; other people's pieces resting on it go with it, and they get a notice), signs → Edit words; someone else's piece → Report; a bush / small rock → Clear |
| Clear tool | click / tap a bush or small rock → Clear bush / Clear rock |
| Stairs | walk onto the bottom step (keys or joystick) to go up a storey; walk back onto the flight from its landing to go down. Click / tap a spot on the floor you are on to walk there; a spot on another storey walks you there via the stairs and ladders on the way (at most three) |
| Loft ladder | walk up to a built ladder and press E (or the action button), or click / tap it: "Climb up" takes you through the gap to the floor above in about 0.6 s; at the top, E or a tap on the ladder ("Climb down") takes you back down |
| Built seats | walk up to a built chair / bench / sofa / bed and press E (or the action button), or click it |
| Menu boards | click / tap a menu board or A-frame (or E / the action button beside it) to read it; inside its builder's shop, **Order** on a line hands you the item (free: prices are for show). See [Menu boards and orders](#menu-boards-and-orders) |
| Settings → Controls & camera → Jump button | on by default: shows the touch jump button (the switch shows on every device, "On touch screens"); off hides it, remembered on this device |
| Settings → Stuck somewhere? (also in the build dock's ··· menu) | Unstuck: back to the Town Square (once every 30 s) |
| Settings → Display → Performance | fps · typical / slow frame ms · draw calls, measured on this device; nothing is sent unless you choose Send this reading |
| Settings → Controls & camera → Snow play | off by default: snowball fights while snow lies, only with others who switched it on too (also the snowflake pill in the top bar while snow lies). Remembered on this device |
| Settings → Display → Falling snow | on by default: snowflakes while it snows; off draws none (snow on the ground stays). Reduce motion halves the flakes and stills their sway |
| Walk through a door | enter a building: its roof and the walls between you and the camera fade away (dollhouse cutaway, any camera rotation); walk out and they come back. Clicking a spot inside a building from outside walks you in through the door |

### Arriving

A newcomer's first-visit hint carries a small card, **On the island today**, made only of real numbers the
server returns (`GET /api/today`, a session required, the per-IP `rest` limit, aggregates cached 60 s):
"N visitors in the last day · M here now" (profiles seen in the last 24 h, the viewer included, so one
person's three guest tabs are three visitors; players joined in the world rooms now), the next gathering
this viewer may see ("Next gathering: Piano night, the Café, Today, 20:00 your time"; blocks respected), the
latest Gazette issue's title, and "The fountain is waiting for at least N more people" (the next stage's
distinct people minus those so far; "at least" because stages also need contributions; no line at the last
stage). When nobody else came in the last day, nobody else is here and nothing is planned, it says "Quiet
today. You might be the first." instead of the numbers. A failed request shows no card. The response has
exactly those five fields: no names, ids or positions (the gathering title is already public in What's on).

**Keep your place:** a guest's first placed piece, home made or letter sent brings one gentle note, once per
browser: "Keep your place: make an account (your character and builds come with you)". **Make an account**
opens Settings → You at the existing Create account button; **Not now** closes it for good. An account never
sees it; it takes the shared prompt slot after a gathering's start note and before the readings prompt, and
waits while the helper invite or the letter note shows, and while building (it shows after Done); unanswered, it goes by itself after 15 s.

## Building activities

Rules are data in `shared/src/activities.ts`; the server (`server/src/activities/`) validates every
action (range, same side of the wall, rate limits, per-day limits, moderation) and syncs the result
to everyone (`state.activities`, `state.keepers`). Everything you see is either a real player's
action or clearly the world itself (keepers, a kettle coming to the boil, a hearth burning down).

| Building | Activity | Synced live | Persisted |
|---|---|---|---|
| Café | Keeper **Mara** (barista), 06:30–22:00 | position, task, gesture, on duty | — (simulated from the clock) |
| Café | Order a drink (coffee, tea, cocoa, today's special); sip it; it runs out | the cup in your hand (held item) | no (a drink is transient) |
| Café | Piano (on-screen keys / keyboard) | every note to everyone in or near the café (spatial) | — (a World Memory line, throttled) |
| Café | Stage | soft spotlight on whoever stands on it; their chat carries through the café | — |
| Café | Today's special on the chalkboard | changes with the world day | derived from the day |
| General Store | Keeper **Odile** (shopkeeper), 08:00–19:00 | as above | — |
| General Store | Three free curiosities a day ("on the house, for now"), one per player per world-day, into your things | the table | your collection + the daily limit |
| General Store | Try-on mirror (opens the appearance screen) | your appearance | your profile |
| Town Hall | Keeper **Ferris** (archivist), 08:00–20:00 | as above | — |
| Town Hall | Notice board: pin (≤160 chars, filtered), 2 up per player, expire after 72 h, owner/admin removal, reportable | the board | yes (`activity_notes`) |
| Town Hall | Town poll: one question per world-day, one vote per profile, real tallies ("no votes yet") | tallies | yes (`poll_votes`); the result goes to World Memory + Gazette when the period ends (only if anyone voted) |
| Town Hall | Lectern | spotlight; chat carries through the hall | — |
| Workshop | Keeper **Bram** (tinkerer), 07:00–19:00 | as above | — |
| Workshop | Town project (lumber rack / anvil / kiln): each stage needs N pieces of work by M different players; 3 a day per player | the project on the sawhorses, stage by stage | yes; finished projects change the island for good: lanterns across the Town Square → a weather vane on the General Store → bunting along the dock → window boxes on the Town Hall → a fire ring with lantern posts on the waterfront → lanterns on the Mossy Bridge |
| House 1 & 2 | Light the hearth (burns 20 min; fire, window glow at night, chimney smoke) | lit / burning down | yes |
| House 1 & 2 | Put the kettle on (boils, whistles, steams) | kettle state | no |
| House 1 & 2 | Guest book (≤120 chars, filtered, once per player per day per book, owner removal, reportable) | the book | yes |
| Boathouse | Mend the nets (one section per player per day; a full net is recorded) | mended sections | yes |
| Boathouse | Tide log (like a guest book) | the log | yes |
| Everywhere | Presence: real players inside each building, on the door prompt and the map (0 shown as "nobody inside") | counts | — |

The town projects, in order (`PROJECTS` in `shared/src/activities.ts`; a world that had finished
the first three picks up the fourth when it loads; the keeper says "Every project on the list is done"
only after all seven — the six outdoor ones and then Glazes for the kiln, below): Lanterns for the Town Square, A weather vane for the General Store, Bunting for
the dock, Window boxes for the Town Hall (under its two front windows; they fade with the front wall in
the cutaway), A fire ring for the waterfront (on the shore sand east of the dock, in front of the east shore
bench, off every path and off every straight walk between doors, spawns and things to use, so nobody
walks through the fire: a ring of dressed stones on a packed-sand pad, two lantern posts with hanging
baskets flanking it; the fire burns and the lanterns light by the shared lamp clock, by day it
smoulders; since cycle 5 it is in view from the Waterfront at the default camera rotation — checked
by projecting it in `shared/test/workshopProjects.test.ts` — where it used to hide behind the
Boathouse; screenshots `docs/screenshots/finish/{before,after}/firering-*`), Lanterns for the Mossy Bridge (six, on the inner rail posts).

**Glazes for the kiln** (cycle 06, project 7, the last on the list): nothing new outside — when the town
finishes it, every builder's palette gains two glazed house-roof colours (**sea-green**, **honey**) and two
painted wall colours (**painted sage**, **oxblood**, for walls, windows, doorways and half walls). Until then
those four swatches sit greyed, and a tap says "Made at the Workshop — stage n of 3". The server enforces it:
a locked style is refused ("Made at the Workshop — the town unlocks it by finishing “Glazes for the kiln”"),
whatever a client sends; the unlock is rebuilt at boot from the project's saved list of finished projects
(no table of its own) and reaches every room instance and every late joiner. Existing styles are never gated.
The anti-farming rule that comes with it, `WORKSHOP_MIN_PROFILE_AGE_MINUTES` (default 30): only profiles at
least that old count as different players for a stage. What it does: one person opening fresh guest tabs can
no longer make up a stage's distinct-player threshold on the spot — each extra profile has to wait 30
minutes, and each still does at most `WORKSHOP_DAILY_CONTRIBUTIONS` pieces of work a day. What it does not
do: it raises the cost of farming, it does not make it impossible — someone patient enough to keep several
profiles for half an hour can still count them. The browser suites that finish projects run with it at `0`.
The last three have no colliders and stand only where building is refused, at least 1 m from every
interactable (`shared/test/workshopProjects.test.ts`). Their triangles together, measured in the dev client (`__ELSEWHERE_WORLD__.breakdown()`): about 15,700 (window boxes 5,672; fire ring about 6,000 with its two lanterns and flames; bridge 4,008 with the six panes), under the 20,000 budget. Screenshots: `docs/screenshots/activities/projects-*` (each outcome by day and night, and `projects-sawhorses-stages.jpg`, the three stages of each on the Workshop sawhorses).

Ambient world behaviour: espresso steam while the barista works, steam over cups in hand,
flickering hearths, wall clocks showing the world time, OPEN / CLOSED signs and keepers on duty by
the shared clock (closed buildings stay enterable, just quiet). Sounds (piano, cups, saw / anvil /
kiln, hearth, kettle, pins, pages, ballots, nets) go through the procedural audio system: positional,
muffled through walls, on the effects volume.

Admin: `GET /api/admin/notes?board=&limit=` and `DELETE /api/admin/notes/:id` (notices, guest-book
and tide-log entries). Reports of entries land in the normal reports list with the entry as evidence.

## Player building

The catalog, the grid and every rule are data in `shared/src/building.ts` (client preview and server
validation run the same code); the server (`server/src/building/`) is authoritative; the client lives
in `client/src/build/`.

- **Palette** (tabs Build · Roofs · Signs · Living · Kitchen · Bed & bath · Walls & decor · Garden,
  plus a "Find…" search; 3-4 muted styles per piece): floor tile (2x2 m), wall, wall with window
  (glows at night), doorway (walk-through), half wall, pillar, steps; the **house roof** (below),
  chimney, flat roof tile; signpost (40 characters), and three **facade name signs** — name board
  over a door, hanging bracket sign, small plaque (24 / 18 characters); sofa, armchair, desk,
  bookshelf, floor lamp, table lamp, record player, rugs; dining table, table, chair, stool,
  kitchen counter, stove, sink, shop counter; bed, dresser, chest, bathtub; fireplace; wall shelf,
  three pictures, a wall clock showing the island's time, mirror, curtains (window walls), tall and
  small potted plants; fence, gate, lamp, planter, crate, barrel, bench. Lamps, the fireplace, the
  stove and name signs glow from dusk by the world clock. Since cycle 08w: **string lights** and a
  **wall lantern** (Walls & decor, all year), a **wreath** (Walls & decor) and a **holiday tree**
  (Garden) from 1 December to 6 January, and a **snowman** (Garden) while snow lies — see
  [Lights, holiday pieces and snowmen](#lights-holiday-pieces-and-snowmen). All text is sanitized and profanity-masked
  like chat, refused while chat-muted, and the owner can change it later (remove tool → Edit words).
- **House roof:** one piece covering a whole walled rectangle like the town's houses — scalloped
  tile courses, a continuous ridge, eaves overhanging every side, closed gable ends with a vent.
  Pick Roofs → House roof and point anywhere at a house of yours — a wall (low or high, inside or
  out), the floor inside, or the space above it — and the ghost spans the house; click (desktop),
  or tap then **Place** (touch). One action, from inside or outside, at any camera rotation.
  - *Which rectangle:* the walls of one house (your walls of one storey that touch or nearly touch
    — a gap of up to 1 m, like the end of an odd 3 m side, keeps them together; separate houses
    never merge) give the candidate lines; the rectangle around where you point with your walls
    along at least three sides, each at least half walled, wins (most walled sides, then the most
    closed, then the most wall, then the smallest). So a wall segment left out, an open porch side,
    an odd 3 m side, a garden wall or fence touching a corner, or a neighbour's house next door do
    not stop it. Walls, window walls, doorways and pillars count; **half walls do not** (1.05 m is
    too low to carry a roof — the roof would sit at waist height).
  - *Which storey:* always the top storey of the house — pointing at the ground floor of a
    two-storey house roofs the house; the storey control does not apply to roofs.
  - *Eaves:* 0.45 m on every side, shortened to 0.25 m or 0 next to a protected zone (a path, a town
    building, a streetlight…) so the house still gets its roof; the roof between the wall lines never
    goes over protected land.
  - *Refusals say why:* "Needs your walls on at least three sides — the south and east sides are
    open" (the ghost shows the half-built rectangle in red), "Half walls are too low to hold a
    roof…", "Some of these walls are someone else's — a roof rests on your own walls", "Too far away
    — walk closer" (a roof's range is measured to its nearest edge, not its centre). The ghost is
    green only when `validatePlacement` — the same function the server runs — accepts it; only the
    server's rate limit, caps and blocked-player rule can still refuse a green roof.
  - *L-shaped houses (cycle 05):* one roof over the whole L — two wings at one pitch, a valley at the
    inner corner, continuous eaves, the same tile courses; gable (the wider wing runs through with a
    gable at each end, the other ends in a gable and meets it in a valley pair) or hip (hips at the
    outer corners). The tool looks for an L first: your walls along at least five of its six sides
    (one open side is a porch), each at least half walled, the notch open, no wall across between the
    wings, the whole house (no wall carrying on past an outer corner) and no roof on it yet; else the
    rectangle as above. Wings 2 m wide and up; the ridge height is the wider wing's. The notch is not
    under the roof: the built-interior cutaway, the home's room and the roof clash rule use the two
    wings (`footprintPartsOf`); fade, picking and the cut clip still use the bounding box. T, U and
    other shapes keep rectangle roofs ("One roof covers rectangles and L shapes" when none fits).
  - Gable or hip, gentle or steep; Rotate turns the ridge (not on an L: its outline fixes both
    ridges). 2-12 m per side. An attic floor at the roof's level may lie under it. Two roofs may
    intersect (an L roofed before cycle 05, or by hand: point into each wing) but not mostly cover
    each other. Click / tap two opposite corners for a rectangle the tool does
    not find. The old roof tiles still load and render; the flat tile stays in the palette.
- **Building upward:** with a wall-type piece, point at the upper part (or top) of one of your walls
  and the ghost sits right on top of it in the same line, with the wall being extended highlighted.
  The **storey control** (▲ Storey N ▼ in the dock, PgUp / PgDn) locks the ghost to one storey so a
  run of walls goes in without re-aiming; tap the label to go back to automatic. After each wall the
  ghost moves on to the next segment of the run (desktop: Enter places it; touch: Place again;
  **Next** / N puts it there explicitly). Upper-storey ghosts draw over everything so they stay
  readable.
- **Drag to build:** the **Single · Line · Area** toggle in the dock (landscape strip: under ···).
  Single is the one-piece flow above. In Line a press-drag on the ground lays a straight run of
  walls, window walls, half walls or fences, snapped to the 1 m grid and to the axis you dragged
  along most; in Area it lays a rectangle of floors or rugs at their footprint spacing. At most 16
  pieces per drag; cells already holding the same piece are left out. Every cell gets its own ghost,
  green or red with the reason (hover or tap a red one), from the same `validatePlacement` the server
  runs; the status line counts it ("6 walls"). Release (desktop) or Place (touch) sends the pieces
  one after another as ordinary placements ("placing 4 of 9…", then "7 placed, 2 refused"): no batch
  message, the same rate limit (8 at once, then 2 a second), caps, bans and blocked-player rule per
  piece, each re-checked just before it is sent so on a slope the next piece joins the level of the
  ones before it. A refused spot is skipped; a rate limit is waited out once; a cap, ban or switched-
  off building stops the rest with the reason; Esc, leaving build mode or losing the connection drops
  the rest (what is in stays). One Undo takes back the whole drag, top storey first. Roofs, mounts,
  table-top pieces, steps, doorways, pillars and furniture stay single. A 4 x 4 m room (8 walls, 4
  floors) is 5 drags instead of 12 aimed placements.
- **Wall mounts and table tops:** name signs, pictures, shelves, the clock, the mirror and curtains
  snap onto the face of the wall under the cursor (on a doorway only above the door; curtains only on
  window walls; one thing per height band per face). Table lamps, small plants and the record player
  stand on a table, desk, counter, dresser, chest, barrel or crate under the cursor (or the floor).
- **Sitting:** built chairs, stools, benches, sofas, armchairs and beds use the same sit interaction
  as the town's benches (walk up and press E / the action button, or click them): server-authoritative
  seats, seen by everyone, freed when you get up (beside the seat). A seat someone is sitting on
  cannot be removed (a moderator's removal stands them up).
- **Clearing bushes, small rocks and trees:** a placement blocked only by a bush, a small rock or a
  tree trunk says so and offers **Clear bush** / **Clear rock** / **Clear tree**; or use the **Clear**
  tool (or the Remove tool) on one — a tree is picked by its trunk or crown. Only on open, buildable
  land — never big rocks or anything in protected town zones. Each clear is server-validated (range,
  rate limit, the daily allowance), recorded (who, when), persisted, and synced to everyone and to
  late joiners; a cleared rock or tree stops blocking movement and click-to-move, and a tree's trunk,
  crown, shadow and falling leaves go with it.
  - *Allowance:* `BUILD_CLEAR_DAILY` clears per player per day; **a tree uses 3** (a bush or rock 1),
    so 20 a day is at most 6 trees — trees are big and slow to come back. When a tree would go over,
    the refusal says how many are left ("A tree uses 3 of your 20 clears a day — you have 2 left
    today").
  - *Kept trees* (refused with the reason on the card: "This tree in The Woods can’t be cleared"):
    every tree in **The Woods** (the island's forest — its trails, forest ambience and the secrets
    hidden there, like the Carved Owl carved into a trunk); trees within **4 m of any interactable**
    (a secret, a trail sign, a lantern, a pickup, a bench — they are part of it); and trees in
    protected land (town buildings and their doors, paths, the Town Square, The Unknown, spawn
    points, landmarks, the dock, the shore). 55 of the 175 trees stay; 120 can be cleared.
  - *Regrowth:* after `BUILD_REGROW_HOURS`, only where nothing is built within 1.5 m (a tree: 3 m,
    its crown — any storey) and nobody stands on it, so it never grows into a piece or traps a
    player; moderators can restore any. A cleared tree is no longer drawn on the island map, and
    a cleared tree or rock takes the ground's baked contact shade with it (the terrain re-bakes the
    colours around it).
- **Sloping ground:** house pieces on the ground storey (floors, walls, window walls, doorways, half
  walls, pillars) stand **level, propped on a stone foundation** — a coursed fieldstone plinth (staggered
  stones, pale lime pointing, drawn by the material in world space so neighbouring plinths line up)
  under a capstone course with bevelled top edges, from below the lowest ground under the piece up to
  its level, and stone steps with a worn nose down from a propped doorway on each side without a floor.
  The look is visual only: plinth extents, step count and tread tops are the shared `doorStairsOf` /
  `walkSurfaceAt` heights (`client/test/foundationLook.test.ts`; at most 1.34 x cycle 04's triangles). The ghost shows the propped position and its
  foundation, and is green only when the server will accept it (same `validatePlacement`).
  - *Which level:* a piece touching a house of yours takes exactly that house's level (walls, floors,
    doorways line up; roofs, upper storeys, homes and the cut-away work as on flat ground); else a
    piece of yours within 4.5 m whose level fits here (the far wall of a house built walls-first);
    else a new house on sloping ground (0.1 m or more of rise under the piece) levels to the highest
    ground within 3 m, so the rest of a small house fits under the same level. On flat ground pieces
    stand where they always did (the old answers are recorded and tested).
  - *Limits:* a foundation at most **1.5 m** high (at the lowest ground under the piece): beyond that
    a house stands on stilts, and its door steps would run longer than a wall. Measured on the island:
    the old rule (at most 0.5 m of rise under a piece) refused 27.6 % of buildable 2 m cells; now
    about 3 % are refused. Refusals: "Too steep here — its foundation would be 1.9 m high (1.5 m at
    most)", and, where the ground rises steeply above a house's level next to it, "The ground here is
    higher than this house’s floor — start a house on sloping ground from its uphill side". A piece
    on gentle ground (the old 0.5 m limit) is never refused for the house level — it stands on its own
    ground as before. Water, the island's edge, protected zones, caps and rate limits are unchanged.
    Everything else on the ground (furniture, fences, lamps, crates, steps) keeps the old 0.5 m
    limit, except on a floor's boards, which are level.
  - *Walking:* floors never block movement; feet are drawn on the boards (`walkSurfaceAt`) and on the
    door steps, so a player walks up the steps through the doorway onto a propped floor. Build floors
    inside a propped house — without them the inside is the bare slope below the walls' level.
  - Stored pieces keep their stored height (nothing is re-levelled).
- **Grid and storeys:** centres on a 0.5 m grid (structure snaps to 1 m), quarter-turn rotation,
  storeys 2.6 m. Walls stack on walls (two storeys of walls plus a roof and more: level 0..3);
  upper floors and roofs rest on walls/pillars of the storey below, furniture upstairs on an upper
  floor. Upper pieces may only rest on **your own** pieces.
- **Where:** open land of the island only — since cycle 05 including **Cove Meadow**, the new land
  past the Residential District (see [Cove Meadow](#cove-meadow-new-land)). Refused: off-island and water, building footprints and
  door aprons (`PROTECTED_ZONES` from the interiors data, plus 1 m), paths (+0.5 m), the Town
  Square, The Unknown, a margin around every interactable that fits the thing
  (`INTERACTABLE_MARGINS`: 1.6 m around mailboxes, signs, inspect points and the newsstand, 1.0 m
  around streetlights and lanterns, 2.2 m around everything else: seats, doors, stations, keepers,
  the bell, pickups, hidden things…; each reduced margin keeps margin + 0.72 m ≤ the interaction
  radius, so a ring of walls never makes a thing unusable from outside), 3 m around
  spawn points, landmarks (fountain, arch, standing stones), the dock and bridge, ground too steep
  for a foundation (below), trees/rocks/props (bushes, small rocks and most trees: clear them first),
  other pieces of the same layer, a
  solid piece over any player (in any room
  instance), and anything further than `BUILD_RANGE` from you. What may be cleared is still decided
  on the old margins (`NATURE_MARGINS`: path 0.7 m, 2.2 m around every interactable), so the
  clearable set is unchanged (120 of 175 trees).
  Measured (cycle 04, `shared/test/margins.test.ts`, 0.5 m grid over the island's 43,307 land
  points): buildable **27,850 → 28,643 points (64.31 % → 66.14 %)**, +793 points ≈ +198 m²
  (+2.8 % relative); nothing buildable before is refused now. Cycle 05 (Cove Meadow, measured in
  `shared/test/meadow.test.ts` with the same sampler): land **43,307 → 46,308 points (+750 m²,
  +6.9 %)**, buildable **28,643 → 31,402 points (66.14 % → 67.81 %)**, +690 m² net (+9.6 %
  relative): 700 m² buildable on the new land (93 % of it), −42 points (≈ −10 m²) on the old land
  (the trail's and the signpost's margins, less a few seam cells gained).
- **Anti-grief:** per-profile rate limit, per-player and per-world caps, no building within 4 m of
  pieces of someone you blocked or who blocked you, banned and build-banned players cannot build,
  only the owner removes a piece, and Unstuck is always available.
- **Buildable land:** in build mode the ground within build range is softly tinted in 0.5 m cells —
  a faint warm straw tint (no grid) where you can build, a soft diagonal hatch where a bush, small
  rock or tree must be cleared first, a deeper muted brick with sparse light dots along its edge only
  where the land is protected (the rules above), and an ochre fill inside one amber outline where the
  ground is too steep for a foundation (its relief under a 2 x 2 m reference footprint exceeds the
  foundation limit). Cycle 5 made it quieter: about 4–12 % of the cells carry a mark where cycle 04
  drew a pattern in every cell (`client/test/overlayMarks.test.ts`; the classes themselves are
  unchanged). The classes differ in lightness and pattern, not only hue (checked through a
  deuteranopia / protanopia simulation; screenshots `docs/screenshots/finish/{before,after}/overlay-*`). It is approximate — a piece's foundation depends on its own footprint and your house — so
  the piece preview (ghost) has the final say. Cells under existing pieces are not tinted. One draw
  call, rebuilt on the CPU when you move more than 1 m or pieces / cleared plants change (at most
  every 250 ms); off outside build mode, and switchable with **Show buildable land** in the dock's
  ··· menu (on by default, remembered per browser). `client/src/build/BuildableOverlay.tsx`;
  `snapshot().buildOverlay`; screenshots `docs/screenshots/build/overlay-*` (`scripts/shots-overlay.mjs`).
- **Collision:** solid ground-level pieces block movement for everyone (shared collision used by
  server validation and client prediction) and the click-to-move pathfinder; floors, rugs and steps
  never block, doorways and gates are open in the middle. Characters stand on floor boards and steps.
- **World Memory / Gazette:** a resident's first piece, island milestones of pieces placed (10, 100,
  500, …), the first roof that closes walls with a doorway, and a name sign on a finished house
  (walls, doorway, roof): "Ivy named their house “Fern Cottage”" — only real events. Walking up to a
  named house shows "<name> · built by <player>".
- **Rendering:** one instanced mesh per piece kind + style + material (~110 draw calls for 2,000
  mixed pieces of ~40 kinds), heavy ones split by 48 m cells so pieces off screen are not drawn (see
  "Rendering cost"), shadows like the world; roofs and upper storeys over or next to you dissolve (dithered,
  their shadow too), and tall walls between the camera and you thin out. **Built interiors open
  like the town's:** step 0.3 m into a room of built pieces (under a house roof, roof tiles or an
  upper floor — an L house with two roofs is one room — or inside walls on at least 3 sides, up to
  12 x 12 m) and the roof and everything above your storey are gone completely, the walls facing
  the camera drop to clean 0.95 m stubs with a dark cap (with every picture, shelf, clock, mirror,
  curtain and name board on them), and the far walls and all furniture stay whole: no dotted veil.
  It eases in and out over ~0.35 s, follows the camera when you turn it, closes once you are 0.6 m
  outside again, is drawn for you only (everyone else sees the house whole) and costs no extra
  draw calls (19 for the e2e scene with and without it). Build picking looks through the cut.

Measured with `scripts/build-scale.mts` (production build, one machine, headless Chromium with
**software** WebGL — frame times say nothing about real GPUs). Round 2 mix: huts on a grid (half of
them two storeys) each under one house roof (gable or hip, both pitches) with a table, a table lamp
on it, a chair, a picture, a name board, a lamp, a crate, a fence and a planter, then yards of floor
tiles carrying sofas, beds, bookshelves, stoves, fireplaces, rugs, barrels…, then pillars and lamps;
all clearable plants cleared first. 2,000 pieces seeded through the real server path in 5.2 s
(validation 0.19 ms average, 2.6 ms max per placement); a joining browser got them as a 4-chunk
snapshot of 75 KB on the websocket (93 KB as JSON; 9 KB for an empty world) applied in 16 ms; idle
websocket traffic stayed ~30-60 B/s with or without pieces (pieces are not in the Colyseus state);
the build layer drew 113 calls / 0.70 M triangles in 89 instanced groups (whole frame 240 calls /
1.16 M triangles vs 83 / 0.41 M empty; frame time 347 ms vs 247 ms in software rendering; 25 sign
text meshes, 256 night halos); with 30 protocol clients walking, the server's event-loop delay p99
was 12.9 ms with 2,000 pieces vs 12.8 ms with none (timer resolution ~10 ms); `resolveMovement`
next to pieces ~87 µs per 1.6 m move; a restart loaded all 2,000 pieces and was healthy in 0.62 s.
(Round 1, walls/floors/roof tiles only: 47 calls / 0.58 M triangles for the build layer.)

Triangles per round-2 piece (one instance, from the client's templates): house roof 4x6 m gable
3,232 / hip 2,622 (was 854 before its tile courses; a hip never has more than the same-size gable), chimney 308, name board 96, hanging sign 116, plaque 24, bed 720, sofa 804,
armchair 588, stool 124, desk 120, dining table 84, bookshelf 528, dresser 324, kitchen counter 84,
stove 304, sink 92, fireplace 264, bathtub 296, chest 156, barrel 288, floor lamp 96, table lamp 72,
tall plant 652, small plant 176, wall shelf 148, picture 96, wall clock 272, mirror 24, curtains 120,
round rug 288, shop counter 136, record player 136. House roofs are instanced per style + size + shape
(roofs of the same dimensions share one instanced mesh), the rest per kind + style.

### Stairs (stage 2a)

**Stairs** (Build tab) are a 2 x 3 m wooden flight climbing one storey. Place one on your ground floor,
or the ground inside your house, so that its top end meets one of **your** floor tiles on the storey
above (the landing); it works the same on a house on a stone foundation, and from storey 1 to
storey 2. Walk onto the bottom step (keys or joystick) and you climb; at the top you are on the upper
floor, whose open edges and walls stop you, and you come down the same way. Tapping a spot on the
floor you are on walks you there; tapping a spot one storey up or down walks you via the stairs.
Other players see you upstairs at the right height, with your name tag and bubble; inside, the
cutaway shows your storey (the roof and the storeys above go, the floor you stand on stays).

The rules (shared `stairsRule`, so the ghost and the server agree): your own flight, floor and
landing only ("You can only build on top of your own pieces"); helpers may not place stairs ("Stairs
are the owner’s to build"); the flight and the metre in front of its bottom step stay clear of every
doorway's walk-through gap and the metre either side of it, and that metre must be walkable ("Stairs
can’t block a doorway"); nothing of the storey above over the flight and nothing solid on the first
metre of its landing ("Leave an opening above the stairs"); the landing must be your floor ("Stairs
need your floor to land on"). Pieces placed later on the storey above keep that opening clear too,
and a solid piece is never placed over someone standing upstairs. Stairs count against your caps and
the rate limit like any piece.

Nobody is trapped upstairs: after any removal (your own, the pieces that fall with it, a moderator's,
a removed profile) everyone upstairs who no longer stands on a floor, or can no longer walk to a
flight down, is helped down — to the foot of the nearest flight in that house, else just outside its
doorway, else the Town Square — with "You were helped down — the stairs changed". Removing stairs or
a floor is never refused because someone stands on it. A saved upstairs position resumes upstairs
only while that floor and a flight down still exist; Unstuck always works. `BUILD_UPSTAIRS=0` switches
stairs off.

**Living upstairs.** Chairs, stools, benches, sofas, armchairs and beds work on any storey: sit from
the storey they stand on (the server checks it), and others see you seated at the right height. You
stand up onto the same floor, at a spot the rules pick on that storey (in front, beside or behind
the seat; never over a stairwell, a ladder's gap or past a floor's edge); a seat with no such spot is
not sat on ("No room to stand up here"). The ground's rule for occupied seats holds upstairs too: you
cannot take away a chair someone sits on, they can always stand, and a moderator's removal or a
cascade stands them up (helped down if their floor went). Unstuck while seated frees the seat and
takes you to the Town Square. Tap a spot up to three storeys away (or on your own storey): you walk
there up or down any flights and ladders on the way — at most three of them per route; a ladder on
the way is climbed with the ordinary climb (the server's), and if the climb does not come within 3 s
the walk ends with "Couldn’t get there". Not yet: helpers' stairs, and the buildable overlay, map and
pointing per storey (tap an upstairs seat from its own storey, or use E / the action button).

### Loft ladder

A flight of stairs needs 5 m of run; the one-drag 4 x 4 m room has no room for one. The **Loft
ladder** (Build tab) does: a 1 m wide wooden ladder leaning against a wall of your house, under a
gap left in your upper floor (leave one 2 m tile out). Walk up to it and press E or tap it — "Climb
up" — and you climb through the gap onto the floor above in about 0.6 s; at the top, "Climb down"
takes you back. Others see you climb up the rungs and arrive at the right height, never through the
floor. The rules (shared `ladderRule`, so the ghost and the server agree): your own wall behind it
("A ladder stands against one of your walls"), your own floor under it and to step onto ("A ladder
needs your floor above to step onto", "You can only build on top of your own pieces"); nothing of the
storey above over it or a hand's breadth around it ("Leave a gap in your floor above the ladder");
the first metre of the landing clear ("Keep the top of the ladder clear"); never in a doorway or the
metre inside it ("A ladder can’t block a doorway"); the metre in front of it walkable ("Keep the
metre in front of the ladder clear"); helpers may not place one ("Ladders are the owner’s to build");
caps, the rate limit and bans as for any piece. Once it stands, nothing may be built over its gap or
on its landing's first metre ("Keep the gap over the ladder open"). The server climbs you: only from
your level within reach of its spot, only to a spot you can stand on with nobody on it, one climb at
a time. A ladder is a way down like a flight: removing a ladder, its landing or the floor under
someone is never refused; whoever upstairs is left without a way down is helped down (to a ladder's
foot or a flight's, even the one just removed). `BUILD_UPSTAIRS=0`: placing and climbing are refused
("Ladders are switched off"); existing ladders stay drawn.

### Jump

Press **Space** (desktop) or **double-tap** the world (phone: two taps, the second within 0.3 s and
40 px of the first) and your character crouches and hops forward in an arc, up to 1.6 m, landing with
a soft thud. Everyone sees the arc. A hop can land you **on top of** something someone built on the
ground storey, if its top is at most 1.0 m above where you take off: a **crate** (0.72 m), **chest**
(0.58 m), **barrel** (0.9 m), **table** (0.78 m), **dining table** (0.76 m), **desk** (0.76 m),
**kitchen counter** (0.92 m), **shop counter** (1.0 m) or **dresser** (0.95 m) — the first one in front
of you, and not where a lamp, a plant or the record player stands on it. Walls, half walls, fences,
gates and pillars are never stood on (they are boundaries), nor seats, planters, roofs, stairs or
ladders. On a top you can turn, emote, interact and move about on it; walking off its edge (or hopping
again) puts you back on the ground beside it. Walking from one top straight onto the next waits for a
later stage: hop across instead.

The server decides every jump (`C2S.jump` carries only your facing): a hop never passes through
anything a walk would not (walls, fences, gates, a house's walls, town buildings, the shore), it uses
up the same move budget as walking (no speed gain), and it is refused while seated, climbing, on a
flight of stairs or still in the air (2 jumps at once, then 1.5 a second). Upstairs a jump is a hop
along the floor (floor edges and openings stop it like a walk); nobody stands on furniture upstairs
yet. Removing a piece someone is standing on is never refused — they are put down on the ground
beside it — and nothing solid can be built onto someone standing on a top. A game saved while on a top
resumes on the ground nearby; Unstuck always works. `PLAYER_JUMP=0` switches jumping off.

### Menu boards and orders

Under **Signs** there are two menu pieces that share one menu: a **Menu board** (a chalkboard in a
painted frame that hangs on a wall face like a picture, on any storey) and an **A-frame menu** (a small
standing chalkboard for open land or a floor). Instead of words you write a menu in the menu editor: an
optional **title** (up to 24 characters) and **1 to 8 lines**, each an **item** (up to 24 characters), an
optional **price** (up to 8 characters of free text: "2", "3 shells", "free") and how it is served — a
**parcel** (the default) or a **cup**. **Edit words** opens the same editor for your own menu. Menus keep
every rule of signs: the words go through the text filter, nobody writes while muted, banned or
build-banned, the build rate limit holds, only the builder edits, anyone can report a menu (the report
carries the menu as plain words) and admins can remove it.

**Ordering.** Tap a menu to read it. A menu takes orders when it is **in the shop**: inside a room
built of its builder's own pieces (walls around it, roofed or not — the room rule homes use; a board
counts on the room side of its wall, and a helper's board on the owner's wall counts in the owner's
room). To order you stand inside that room, on the board's storey, within 6 m of it, and tap **Order**
on a line. You are handed the item at once — "You take a Fig cake from Ivy's menu." — and hold it like a
café drink: others nearby see a cup or a little parcel in your hand and hear it, never its name; your chip
says "Enjoy your fig cake" (or "Sip your …" for a cup), and it is used up after three goes or a few
minutes. The builder need not be there: there are no opening hours for player shops. One order every 20
seconds, at most 10 from one menu per person per world-day, at most 300 per menu per world-day. A menu
outside any room is for reading only ("Put this menu inside your shop to take orders."). If the menu
changed while you were reading it, the order is refused ("The menu just changed — have another look.").
Someone in a block relation with the builder gets "This menu isn't taking your order."

**Orders are free; prices are for show. There is no money in Elsewhere** — no balance, cost or
payment anywhere; an order changes nothing about you but what you hold and your own order count.

**For the shop's builder.** Your own menu's panel shows today's (world-day) tally per line — "Fig cake
×3" — counted from real orders only, starting at 0 each world-day, and while you are online a quiet note
at most once a minute per menu: "2 orders from your menu" (counts only, never who). Nothing about orders
goes to anyone else, to the Gazette or to World Memory.

### Lights, holiday pieces and snowmen

Cycle 08w (Brief BL). Five pieces, appended to the catalog (their kind indices come after every
earlier kind, so open tabs during a deploy never misdraw old pieces):

| Piece | Tab | When | What |
|---|---|---|---|
| String lights | Walls & decor | all year | a 2 m string of ten bulbs under the eaves of any wall, window or doorway (2.40-2.58 m up); warm white, festive colours (warm, red, green, gold), amber or icy blue |
| Wall lantern | Walls & decor | all year | a glass lantern on an iron bracket (2.10-2.38 m: above a door, beside a window, under string lights); glows and casts its halo like the garden lamp |
| Wreath | Walls & decor | 1 Dec – 6 Jan | a lit evergreen wreath (eight bulbs, a red or gold bow, or berries) at eye height on a plain wall — not on a doorway or a window wall |
| Holiday tree | Garden | 1 Dec – 6 Jan | a small potted fir wound with lights (warm, coloured or gold) and a star on top; 0.8 x 0.8 m, solid, on the ground or an upstairs floor |
| Snowman | Garden | while snow lies | top hat and red scarf, woolly hat and green scarf, or bucket hat and blue scarf; always a carrot nose. 0.7 x 0.7 m, ground level only |

**Lit from dusk.** Bulbs follow the world clock like the build lamps: small coloured glass by day,
bright from dusk to morning (a slow twinkle on the High graphics tier). Nobody switches them on or off.

**The seasons decide, the server enforces.** The wreath and the holiday tree can be put up only in the
winter-lights period (1 December 00:00 – 7 January 00:00 UTC, or as the operator forces it); outside it
they leave the palette, and a forged request is refused "Holiday pieces come out from 1 December to 6
January." **Whatever you put up stays until you take it down** — nothing is removed when the period ends.
The snowman needs snow lying on the ground (snow cover at least 0.25): in winter without snow its tile is
greyed with a small "Needs snow" badge (the full reason in its tooltip and for screen readers) and the server refuses "A snowman needs snow on the ground.";
outside winter it is not in the palette. If the server cannot read the weather (its gate fails, or is not set up yet), it refuses holiday pieces and
snowmen and melts nothing until it can (other pieces are unaffected; the error is logged once). All placement rules of a crate hold for a snowman (buildable land
only — never the Town Square, paths, door aprons, spawn or by interactables; not on anyone; the build
rate limit, bans, blocks), and it counts towards your piece cap.

**Caps.** Three snowmen per person ("You have three snowmen already.") and 60 on the island at once.

**Melting.** When the snow is gone (cover below 0.08 — well under the 0.25 needed to build one, so a
snowman never melts right after it was made), every snowman melts for everyone at once, within half a
minute: it just goes (a short slump on the High tier), with no notice and nothing in World Memory. After a
server restart with no snow, they are gone before the first player arrives. Snowmen carry nothing, so
nobody is moved or trapped by a melt.

**Cost.** Every bulb of every built light is drawn by one instanced layer with the lamps' bulb material
(one draw call, no new shader), created only once a light piece exists; at most 2,048 bulbs on High, 512
on Phone and 256 on Safe, nearest to the camera first. Bulbs in a room's cut-away walls are hidden with
them. The pieces themselves are ordinary build groups (one call per kind and style in view) and cast no
shadows. Measured (`node scripts/perf-festive-build.mjs`, SwiftShader, the brief's staged scene of 20
string lights, 4 wreaths, 4 holiday trees, 3 lanterns and 3 snowmen on a plot of ten walls, same page
before and after; `docs/perf/festive-build-tiers.json`): High +11,600 triangles / +15 calls, Phone +6,284 /
+11, Safe +5,836 / +11; one program more on every tier — the garden lamp's glow, first used by the
lantern (without lanterns: 0).

**Taking them down (cycle 09, Brief TD).** The owner's ruling stands: holiday pieces stay after 6 January
for as long as their owners leave them ("It could be kind of funny if they end up leaving them"), and none
can be put up after it. Nothing reminds you, nothing asks, nothing comes down on its own. If you do want
yours down, the remove tool shows **Take down my holiday pieces (N)** — all year, only while you have at
least one wreath or holiday tree of your own up. Press it once ("Take down N? Press again"), then again
within six seconds, and the server (`C2S.buildTakeDown`) takes down your own wreaths and holiday trees —
the pieces you placed, never a helper's or anyone else's — each through exactly the rules of a single
remove (yours; nothing of yours resting on it; nobody sitting on it; bans as for a remove). Up to 40 per
press ("Press again to take down the rest."); string lights, lanterns and snowmen are not included. One
toast tells you how many came down and why any stayed; nobody else is told anything. Rate-limited per
person (two presses, then one every 30 s, each also one token of the build limit).

## Cove Meadow (new land)

Cycle 05 adds real land to build on: **Cove Meadow**, a gently rolling, empty headland on the
south-west coast past the Residential District, reached by the **Meadow Trail** (a short dirt
path from the west side of the Residential loop, between the Post House's garden and House 4) and
marked by a signpost, "Cove Meadow — open land". It is buildable like any open land; stage 1 has no
trees, lamps or other nature of its own.

- **Shape** (`shared/src/world/meadow.ts`): a rounded ellipse (superellipse) laid along the old
  coast, 50 m along it and 26 m across — at most **18 m out past the old coastline**, 8 m back over
  the old land — inside `WORLD_BOUNDS`; its ends are eased into the old coast, so the two coasts
  meet in a soft curve. Ground: 0.25 m at the seam (the old coastline) and at the new outer edge,
  rising over 6–8 m to a plateau of 1.1–1.35 m with a low roll; outside the edge it drops into the
  sea like the old coast (0.5 m per m).
- **Nothing that exists moved:** every height on the old land is bit-identical (tested on a 0.25 m
  grid against a frozen copy of the cycle 04 height function); the trail and the sign are
  `natureNeutral`, so every tree, rock and bush keeps its id and position (frozen list), and what
  can be cleared (120 of 175 trees, 18 rocks, 125 bushes) and why a tree is kept are unchanged; the
  trail is routed clear of every tree, bush, rock, garden fence and recorded placement. A world saved
  before loads unchanged: pieces, cleared plants and player positions are all on the old land.
- **Land:** `isOnIsland` / `inlandDistance` / `islandOutline` keep their old meaning (clearing is
  decided on them); `isOnLand` / `landDistance` / `landOutline` describe the enlarged island, and
  building's bounds, the ground colours and sand band, footsteps, the shore ambience and the map's
  coast use them. Walking, collision, the shore slide, click-to-move and water foam follow
  `terrainHeight`, so the new coast behaves like the old one (tested: every walkable meadow cell is
  reachable from the Town Square, a NavGrid path from every spawn, no step into deep water).
- **Measured** (0.5 m grid, build margins; `shared/test/meadow.test.ts`): **+750 m² of land
  (+6.9 %)**, **700 m² of it buildable**; the island's buildable land goes from 28,643 to 31,402
  points (66.14 % → 67.81 % of the land; +690 m² net, +9.6 % relative). Rendering: the meadow adds
  no terrain triangles (the ground mesh always spanned `WORLD_BOUNDS`), up to 150 grass tufts and a few
  wildflowers; `npm run perf:baseline` has a `meadow` view.
- **Tests:** `shared/test/meadow.test.ts`; browser suite `npm run e2e:meadow` (port `MEADOW_PORT`
  2691: walk there by click-to-move, build a roofed hut by touch, restart, late joiner, the map).
  Screenshots: `docs/screenshots/meadow/`.
- **The entrance is solid (cycle 07):** the two gateposts and five lantern posts along the Meadow
  Trail stop you like any other post. They stand at the trail's edge, so walking the trail is
  unchanged; the gateposts are 1.9 m apart, wide enough for click-to-move to route through the gate, and the server corrects anyone who walks into one (`server/test/meadowPosts.test.ts`).

## Rendering cost (measured)

Draw calls / triangles from `window.__ELSEWHERE_WORLD__.info()` (dev client, 1440x900, headless
software WebGL, empty build layer, two keepers on duty). **Time of day changes the numbers a lot**:
low morning and evening sun widens the shadow pass (medium, default view: ~183-198 calls / 0.97-1.0 M
triangles at 07:12 versus ~130-142 / 0.80-0.84 M at midday), so compare at the same `?time=`. At
midday (`?time=0.5`):

| View | low | medium | high |
|---|---|---|---|
| Default view after joining (three spawn points) | 78-85 / 0.37-0.42 M | 130-142 / 0.80-0.84 M | 138-143 / 0.89-0.98 M |
| Town Square (`?cam=town_square`) | 131 / 0.55 M | 263 / 1.20 M | 265 / 1.33 M |
| Inside the Café (`?cam=cafe&inside=cafe`) | 136 / 0.48 M | 244 / 1.00 M | 244 / 1.13 M |

Against the MVP (before interiors, building and activities) at the same views, spawn and time: +4 to
+24 draw calls and +1 to +14 % triangles, the most inside the Café (medium 220 → 244 calls, 0.88 →
1.00 M triangles: the barista and the live activity dressing). Frame time in
software rendering says nothing about real GPUs.

**Frame meter.** Settings → Display shows one quiet "Performance" line under Graphics: frames per second ·
typical / slow frame (median / 95th percentile of the last 300 frames, ms) · draw calls of the last frame
(desktop and phone; production builds too; nothing leaves the device). `snapshot().frame` carries the same
(`fps`, `p50Ms`, `p95Ms`, `calls`, `triangles`) next to the older 600-frame fields (`n`, `avg`, `p95`,
`max`, `over50`). It is there for readings on real devices; numbers from this machine (software WebGL,
1-2 fps) say nothing about them.

**Build pieces off screen (chunked instancing).** Each instanced build group whose pieces add up to at
least 8,000 triangles is split by a 48 m square cell (`BUILD_CHUNK_M`, `BUILD_SPLIT_MIN_TRIS` in
`client/src/build/BuildLayer.tsx`); each group's bounding sphere is fitted around its instances' box
(three.js's own grows instance by instance and depended on the order pieces arrived in), so frustum
culling skips the cells out of view in the camera and the shadow pass. `npm run perf:baseline`
(`scripts/perf-baseline.mjs`: dev client, `PERF_SERVER_PORT` 2672 / `PERF_VITE_PORT` 2673, the 2,000-piece
mix seeded through the real server path in a fixed order, `?time=0.5`, medium, 1440x900, one player at the
same spawn point, alone in the room) writes `docs/perf/baseline.json` and fails if visible build triangles
or whole-frame calls rise more than 10% over the committed file. Whole-frame calls are compared with the
rest of the world held at the reference: the shop keepers walk server-timed routes in and out of the view
and the shadow box (up to ~70 calls apart in the Town Square between identical runs), so only the build
layer's own calls (counted per pass by the renderer) move the check. Only counts are compared.

| View (2,000 pieces) | pieces in view | visible build triangles before → after | build draw calls, camera + shadow pass, before → after | whole-frame calls before → change |
|---|---|---|---|---|
| Default spawn | 20 | 683,964 → 396,076 (−42 %) | 95 + 74 → 117 + 109 | 306 → +18.6 % |
| Town Square (`?cam=town_square`, the busiest) | 337 | 687,354 → 520,210 (−24 %) | 98 + 82 → 155 + 133 | 448 → +24.1 % |
| Island corner, no pieces (`?cam=-62,-74,30`) | 0 | 560,372 → 129,228 (−77 %) | 44 + 49 → 36 + 35 | 173 → −12.7 % |

Before = `docs/perf/baseline-before.json` (the cycle 1 renderer plus only the counters). Targets: corner
−60 % and default −25 % visible build triangles, default whole-frame calls at most +20 % and the busiest
view at most +25 %. No cell size meets the brief's original default-view limit of +15 % together with the
busiest-view limit (`docs/perf/chunk-sizes.json`: 24, 32, 40, 48 and 96 m, with and without the
8,000-triangle rule, and a grid centred on the square). By the cycle 02 orchestrator's ruling, 48 m with the
rule was kept and the default-view limit relaxed to +20 % for this cycle: the extra calls come from the
shadow pass, whose box is larger than the view, and per-pass culling is a later item (backlog).

**Build shadows culled to the view (cycle 03).** Right before each render, every solid build group casts a
shadow only if its shadow can fall inside the camera's view: its sphere and its box, swept away from the
key light down to below the water line, grown by 2.5 m, against the camera frustum
(`client/src/build/shadowCull.ts`, unit-tested at all four rotations, both zoom extremes, 07:12, noon,
evening and moon light, including a brute-force check that a shadow on screen is never dropped). Receiving
shadows, fades and cuts, the cutaway and picking are unchanged. In the dev client `?shadowcull=0` turns it
off (read every frame); `node scripts/shots-shadowcull.mjs` shoots the same view off / on / off and marks
in red the pixels where "on" differs while the two "off" shots agree (`docs/screenshots/perf/shadowcull-*.jpg`:
07:12 and noon, two rotations, widest zoom, plus the up-light screen edges at full size at the default zoom).
Reviewed: the red is 0.4-0.5 % of the screen at the widest zoom and 1.3 % at the default zoom, all on
animated things (fountain water, swaying tree edges, the idle player, the HUD clock); no shadow differs at
the screen edges.

| View (2,000 pieces) | build shadow-pass calls, cycle 02 → now | build camera calls | visible build triangles | whole-frame calls (not gated) |
|---|---|---|---|---|
| Default spawn | 109 → 93 (−15 %) | 117 → 117 | 396,076 → 396,076 | 452 → 347 |
| Town Square (`?cam=town_square`) | 133 → 122 (−8 %) | 155 → 155 | 520,210 → 520,210 | 623 → 545 |
| Island corner (`?cam=-62,-74,30`) | 35 → 22 (−37 %) | 36 → 36 | 129,228 → 129,228 | 156 → 138 |

Measured with `npm run perf:baseline` on cycle 02's tree plus only this change; whole-frame calls also move
with the keepers' routes. **On the combined cycle 03 tree** (cycle 03 QA, `--write`, then a green compare run
with identical counts) `docs/perf/baseline.json` reads:

| View (2,000 pieces) | pieces in view | build shadow-pass calls | build camera calls | visible build triangles | whole-frame calls |
|---|---|---|---|---|---|
| Default spawn | 25 | 101 | 125 | 431,204 | 367 |
| Town Square (`?cam=town_square`) | 381 | 127 | 166 | 578,686 | 566 |
| Island corner (`?cam=-62,-74,30`) | 0 | 19 | 44 | 111,652 | 147 |

The seeded scene itself changed: the seeding clears every clearable plant first, and trees are clearable
now, so the same 2,000-piece plan lands partly on former tree spots (212 build groups instead of 204, all
build triangles 704,904 → 706,376, 5 more pieces in the default view and 44 more in the Town Square). Against
the isolated tree's file the Town Square's visible build triangles were +11.2 % (over the 10 % gate) for that
reason alone, so the reference was re-written; compare runs against the new file pass with identical counts.

**Cycle 04 tree** (cycle 04 QA): the compare against the cycle 03 file passed, and the passing run re-wrote
`docs/perf/baseline.json`. The scene moved again because Brief G's smaller margins open more land, so the
same plan lands differently (all build triangles 706,376 → 706,688): default 41 pieces in view, 439,550
visible build triangles (+1.9 %), 126 + 103 build calls, 371 whole-frame calls; Town Square 437 pieces,
584,300 (+1.0 %), 170 + 129, 574; corner 0 pieces, 122,338 (+9.6 %, close to the 10 % gate), 45 + 19, 146.
The buildable-land overlay (Brief O) is not part of these views (they are outside build mode): it draws 0
calls outside build mode and exactly 1 in it (checked on desktop and on a phone in landscape). The brief's target (−30 % default, −20 % Town Square)
was withdrawn by the cycle 03 orchestrator: the shadow pass already drew about the groups the camera draws
(default 98 vs 97, Town Square 122 vs 122 solid groups), and groups in view must cast, so culling whole
48 m groups cannot reach it. Finer-grained culling (per instance, or smaller cells for large groups) is in
the backlog. The baseline script now keeps a protocol client in the room until the measuring browser has
joined: an emptied room used to be disposed, and the browser then joined a new one at the first spawn point
(−4.5, −0.6), which failed the same-spawn check in some runs.

**Cycle 05 tree** (cycle 05 QA, all five briefs merged): `npm run perf:baseline -- --write`, then a compare
run against the committed file passed with identical build counts. The plan now places 1,982 of its pieces
(the cycle 05 land and margins move where the yards fall), so build triangles are 702,412 (265 groups).
Whole frame (calls / triangles), measured the same day on the same machine, like for like:

| View | Cycle 05 tree | Same tree without Cove Meadow | Cycle 04 tree (9b9fe42) | Meadow effect (triangles / calls) |
|---|---|---|---|---|
| default | 547 / 2,052,180 | 549 / 2,048,292 | 547 / 2,032,148 | +0.19 % / −0.4 % |
| town_square | 687 / 2,556,776 | 696 / 2,558,936 | 694 / 2,544,768 | −0.08 % / −1.3 % |
| corner | 150 / 611,676 | 156 / 611,288 | 154 / 596,008 | +0.06 % / −3.8 % |
| meadow | 212 / 901,352 | 215 / 895,060 | — | +0.70 % / −1.4 % |

"Without Cove Meadow" is this tree with the MD merge reverted (world data, terrain, grass tufts, map,
audio). Every existing view is inside MD's cap (+3 % whole-frame triangles); MD's builder had measured
default +0.23 %, Town Square 0 %, corner +1.71 % in isolation — default and Town Square confirmed, the corner
came out +0.06 % here (the two trees seed 18 pieces differently, which moves the corner's shadow-pass
triangles by about as much as the meadow's tufts). Calls are 2-9 fewer in every view (the cycle 05 tree seeds 18
fewer pieces). Against the cycle 04 tree: +1.0 % / +0.5 % / +2.6 % triangles (FP's plinths and
the build pieces), calls within ±4. Note: the committed cycle 04 file said 371 / 574 / 146 whole-frame calls;
the same cycle 04 commit measures 547 / 694 / 154 today, so that file's whole-frame numbers came from a
different browser or renderer setup and are not comparable — the compare gate holds the world's share at
the reference and so never noticed. Build counts were identical on both days.

## Homes

A player who has built a house can make it their **home** (one per player). In build mode, pick
any piece of your house with the remove tool: the card offers **Make this my home** (or, on your
home, **This is your home** and **Stop calling this home**); a refusal shows its reason. Walking up
to a home shows a quiet label, "Fern Cottage · Ivy’s home", and "· 2 inside" when real players
stand in it (counted from the positions this room instance syncs, like the online count; nothing is
shown for 0). The Home panel shows your home's name and place, **Show my home on the map** (off by
default: others then see a quiet pin "Fern Cottage · Ivy" on the island map, never whether you are
online; its label sits beside the pin on whichever side is free of the district names and other
pins (`client/src/ui/lib/mapLabels.ts`), falls back to the home's name alone, and in a tight spot
the pin goes unlabelled and a tap shows its name) and **Stop calling this home**, or how to make one, and your letters (below); building with friends, decorating, shops and a currency
stay "Planned" cards (the "letterbox at home" card went when the letterbox came: see "By the door" below).

- **The rule** (`shared/src/homes.ts`, `checkHouse` / `houseFor`): the room is found with the
  built-interiors `enclosureAt` over an index of the **owner's pieces only** (a point 0.6 m inside a
  selected wall or doorway, the centre of a roof or floor tile): it must be roofed by one of the
  owner's roofs, with at least 4 of the owner's walls (wall / window / doorway) on its outline and at
  least one doorway. The name is the owner's facade name sign (name board, hanging sign or plaque on
  an outline wall, facing out). Nothing anybody else builds — a roof against an open side, a wall
  through it, a sign on it — changes the result.
- **Server** (`server/src/homes/`): one row per profile in table `homes` (migration 6: world,
  profile, door piece, `show_on_map`, created_at; the room is not stored — it is recomputed from the
  owner's pieces at load and after every change of the owner's pieces within 1 m of it, including
  cascades and admin removals; if it no longer qualifies the home is cleared and the owner told).
  `C2S.homeSet {pieceId}` (owner of the piece only; refused while build-banned; a second one moves the
  home), `C2S.homeClear`, `C2S.homePin {on}`, each answered with `S2C.homeResult` and rate-limited
  per profile (`CONFIG.rateLimits.home`). Sync is not in the room schema: `S2C.homes` after the build
  snapshot (join and `C2S.buildSync`), `S2C.homeChanged` to every room of the world. The pin is
  filtered per recipient on the server: never shown to anyone in a block relation with the owner
  (either way), hidden for everyone while the owner is banned or build-banned; a block, an unblock
  or a new / revoked sanction re-sends it at once (a sanction that runs out on its own within 30 s).
- **Memory:** `home_made` (once per profile per door piece, no location) and a Gazette line "Ivy
  made Fern Cottage their home".
- **By the door** (cycle 04, `server/src/homes/door.ts`, shared `doorSpots` / `atHomeDoor`): every
  home has a letterbox and a guest book 0.7 m inside its doorway, one to each side (moved along the
  wall when furniture takes a spot; just outside the door when nothing inside is free; drawn by
  `client/src/build/HomeDoor.tsx` as two instanced meshes, no colliders). They are interactables
  `hl:<profileId>` (kind `home_letterbox`, never a `mailbox`) and `hb:<profileId>` (`home_book`),
  resolved through the interactable resolver **chain** (`addInteractableResolver`; building's legacy
  slot is consulted first) only while the home exists; radius 1.5 m, and the server also requires
  the player inside the room (+0.3 m), in the doorway band, or (spots outside) in front of the door —
  never through a wall. Only the owner opens the letterbox (anyone else gets nothing). The guest
  book: entries in `activity_notes` (board `home:<profileId>`), sent on open (`S2C.homeBook`) and
  pushed to open viewers; never in `state.activities`, World Memory or the Gazette. One signature per
  profile per book per world day, ≤ 120 characters (sanitized, profanity-masked), paused while
  chat-muted, rate limit `homeBook` per profile, reportable; the owner takes down any entry, the
  author their own; a block either way answers only "You can’t sign this book." Entries belong to
  the profile's home: cleared, the book is gone; made home again, they return. Sign / remove /
  report ride on `C2S.interact {id: 'hb:…', action, text | entryId}` (answer `S2C.homeBookResult`).

Screenshots (from `npm run e2e:homes`): `docs/screenshots/homes/` — the Home panel without a home
(desktop, phone) and with one (desktop; "phone" is the same page at 412 x 915), the make-home card,
the approach label (phone, desktop) and the map pin (phone, desktop).

### Helpers (stage 1)

A home owner invites up to 4 helpers from the Home panel (players standing near them in the same
room instance, within chat proximity by server positions); the invitee answers on a toast (or in
their Home panel; the toast sits at the top of the screen with the other notices, clear of the
touch controls). An invitation runs out after 24 h; the owner can remove a helper and a helper can
stop helping at any time; a block either way ends the relation at once. Rate limit `homeHelper` per
profile (`C2S.homeHelper`, answers `S2C.homeHelperResult`; `S2C.homeHelpers` to your own sessions).

Inside the owner's home room (+1 m), an accepted helper may rest pieces on the owner's pieces:
furniture on the floor, things on the owner's walls and tables, upper-storey walls and floors. Not
roofs, not ground walls or floors, and nothing on the ground floor of a house on a stone foundation
(stage 2). Each such piece records the owner as its host (`build_pieces.host_profile_id`, migration
7) and counts against the helper's own piece cap. Nobody is griefed out of their own pieces: the
owner never builds on helper pieces (a roof over helper walls says "Some of these walls were added by
a helper — remove them or let them stay unroofed"), helpers never build on each other's, nothing of
anyone else's may come to rest on a new helper piece; the host can always remove what it hosts;
removing your own piece takes other owners' pieces resting on it with it (they get a notice),
whatever the home or relation status, while your own pieces on it still refuse as before. The
selection card says "Added by B for you" with Remove. Rules: `shared/src/helpers.ts`,
`validatePlacement` / `removalPlan` in `shared/src/building.ts`; server `server/src/homes/helpers.ts`.

### Letters (stage 1)

At the Post House **writing desk** you write a private letter (up to 400 characters) to someone you
may reach; only they can read it, at the Post House **pigeonholes**, where they can throw it away or
report it. The Home panel shows "N letters waiting at the Post House" and a **Receive letters**
switch. You may write to: the owner of a home pinned on **your** map (`homes.wireFor(home, you)`,
so a block, which hides the pin, also closes this route); anyone whose letter is still in your
pigeonhole; someone in the Post House with you now, in the **same room instance** (other instances
would reveal people you cannot see).

- **Server** (`server/src/letters/`): `C2S.letterSend {to, text}` checks, in order: reach of the
  desk (range + same side of the wall), not chat-muted, `sanitizeMultiline` + profanity mask and
  1-400 characters, rate limit `letter` (per profile), 5 letters per sender and 1 per sender →
  recipient per real (UTC) day, then the recipient (exists, not banned, letters on, no block either
  way, a route), then a full pigeonhole (50: the oldest read letter makes room, or "Their pigeonhole
  is full"). Every refusal about the recipient answers the **same** text, "This letter can’t be
  delivered."; the reason codes are internal (tests, debug log). A sender only ever gets
  `S2C.letterResult` ("Posted." or a refusal): no read receipt, no delivery or online signal.
  `S2C.lettersWaiting {count, receiving}` goes to the recipient's own sessions (and at join).
  `C2S.letterList` (at the pigeonholes; marks them read), `letterDelete` / `letterReport` (recipient
  only; a report is a normal report with the text as evidence), `letterRecipients` (the routes you
  have now), `lettersReceive {on}`. Admin: `GET /api/admin/letters?profile=` (read-only).
- **Storage** (no migration): rows in `mail_notes` with `mailbox_id = 'letters:<recipient>'` (so a
  forged `mailRead` / `mailSend` on such an id is refused: it is no mailbox); read ids in the world
  set `letters:read:<profile>`, the switch in world kv `letters:off:<profile>`. The daily caps are
  counted in memory, seeded from `mail_notes` after a restart. Nothing goes to World Memory or the
  Gazette. `LETTERS_PER_DAY`, `LETTERS_PER_PAIR_PER_DAY`, `LETTERS_INBOX_MAX` override the caps
  (tests).
- **More ways to post** (cycle 04): **Write a letter** on someone's player card posts without the
  desk, but only to someone in the **same room instance** within chat proximity (18 m, server
  positions); anything else is the same "This letter can’t be delivered." (`letterSend {…, via:
  'card'}`). **Reply** on a letter (pigeonhole or home letterbox) uses the reply route only, from the
  pigeonholes, the desk or your own letterbox (`via: 'reply'`). Your home's letterbox lists your
  letters through the same `letterList` path as the pigeonholes (marks them read everywhere).
- **You have a letter** (cycle 07): when a letter arrives you get a note, a badge on Home and a mark
  on the map; only you see them. All of it comes from your own `lettersWaiting` on your own client
  (`client/src/ui/letterNotice.ts`; no server change): a note "You have a letter waiting at the Post
  House" ("…or your letterbox" with a home) with **Show me** (opens the map) once per increase and
  never while **Receive letters** is off (it waits while a helpers invite shows); the unread count on
  the **Home** button; the Post House always labelled on the map, with an envelope on it and on your
  own home while letters wait; and your own letterbox's flag up on your screen only (everyone else
  always sees every flag down). They clear with the next `lettersWaiting` after you read or delete.

### Gatherings ("What's on")

Anyone may plan a **gathering** at a town place or at their own pinned home: a short title, a place and a
start time. Others say **I'll come** (and may take it back). Everything shown is a real player's action:
nothing is pre-seeded, the empty list says so, and counts are real answers.

- **Where you see it.** The Gazette's third tab, **What's on**: upcoming and happening-now gatherings,
  each with its start in **your own time** (the browser's time zone, labelled "your time"; never the
  world clock), the place, who posted it, how many said they'll come and the **I'll come / Take it back**
  button. The poster also sees the names of who is coming, and may **Cancel**. Everyone else may
  **Report**. **Plan a gathering** opens the form: title (up to 48 letters), place (a town place, or "My
  home" once your home is on the map), date and time in your own time. It lasts an hour.
- **When it starts**, everyone who said they'll come and is online gets one note, "Piano night is starting
  at the Café", with **Show me**, which opens the map. While it is on, the map marks the place (at most 5
  marks). No browser notification, no sound, nothing outside the game.
- **Afterwards.** If at least **2 different players** were at the place during the hour (counted every 5
  s from the server's own positions; two tabs of one profile count once), World Memory records
  `gathering_held` with the place and the count only, and the Gazette may say "2 people gathered at the
  Café." The title and the names never reach the Gazette. One person or none: nothing is recorded.
- **Rules (server).** `C2S.gathering {action: post | rsvp | unrsvp | cancel | list | report}`; every answer
  is `S2C.gatheringResult`. Posting needs a profile at least 30 minutes old
  (`GATHERING_MIN_PROFILE_AGE_MINUTES`), not chat-muted, not banned or build-banned; the title is sanitized
  and profanity-masked (a title that is only masks is refused); the start is a whole 5 minutes, 15 minutes
  to 7 days ahead; a home gathering needs your home pinned. One upcoming gathering per profile, 30 in the
  world, 200 going per gathering, 10 gatherings you are going to. Posting and answering share the
  per-profile `gathering` rate limit (4, then one per 10 s); reports use the report limit. Players who
  block each other (either way) never see each other's gatherings, and an RSVP or report across a block
  is answered like a missing gathering. A home gathering is cancelled when its home leaves the map.
- **Moderators** (Brief MO) see **Remove (moderator)** on other people's gatherings. It sends MO's
  `removeNote` (the server checks the moderator on every action and writes the audit); the gathering
  leaves every list within 30 s, like an admin removal.
- **Storage** (no migration): one `activity_notes` row on board `gatherings` per gathering (the admin notes
  route lists and removes them: `DELETE /api/admin/notes/:id` takes it off everyone's list within 30 s);
  who is going in world kv `gathering:going:<id>` (deleted when it ends); `gathering:held:<id>` when it was
  recorded.
- **Tests.** `shared/test/gatherings.test.ts`, `server/test/gatherings.test.ts`,
  `client/test/gatheringsUi.test.ts`, and `npm run build && npm run e2e:gatherings` (port
  `GATHERINGS_PORT`, default 2711; desktop A in New York time, Pixel 7 B in Tokyo time, desktop C in London
  time; A is a registered moderator; 6 named checks; 13 to 20 minutes, since it waits for a real start and end). Screenshots in
  `docs/screenshots/gatherings/` (`GATHERINGS_SHOTS`).

## Weather and seasons

Cycle 08w. **The server decides, every client hears.** The world has one season, from the server's UTC
date (northern meteorological seasons: Dec–Feb winter, Mar–May spring, Jun–Aug summer, Sep–Nov autumn),
a winter-lights period (1 December 00:00 to 7 January 00:00 UTC) and weather: `clear`, `overcast` or
`snow`, with an intensity 0..1, plus how much snow lies on the ground (0..1, visual only). Everyone in every
room sees the same thing at the same moment, a late joiner gets it with its join, and a restart changes
nothing: there is no real-world weather service and nothing is stored.

- **Deterministic.** Weather comes in real-time slots of 30 minutes; a front of 3 slots (90 minutes) keeps
  one kind, drawn from a hash of the seed (the persisted world id, or `WEATHER_SEED`) and the front's
  number with the season's table (winter: 36 % clear, 24 % overcast, 40 % snow); each slot draws its own
  intensity, skewed light. Snow on the ground is replayed over the last 48 hours from those slots: about
  2 hours of moderate snow covers the ground, and it melts over about 16 hours in winter (fast in other
  seasons). All numbers are in `CONFIG.weather` (`shared/src/config.ts`).
- **Delivered**, not synced as state: the server re-evaluates every 10 s (once per process) and sends
  `S2C.weather` to each joining session right after its welcome and to a room when what clients see
  changes. Clients fade between two states over 90 s (`rampMs`). No client message changes the weather.
- **Visual only.** Walking, jumping, collision and navigation never read it. (Snowmen, which need snow on
  the ground, are a building rule; see Player building.)
- **Rain** (cycle 09, Brief RA): spring showers; see "Rain" below. `RAIN_ENABLED=0` sends a rain front as
  `overcast`, refuses `WEATHER_FORCE=rain` with a warning, and the admin route refuses it.

**Switches.** The env table above (`WEATHER_ENABLED`, `WEATHER_FORCE`, `WEATHER_FORCE_COVER`,
`SEASON_FORCE`, `FESTIVE_FORCE`, `WEATHER_SEED`, `WEATHER_SLOT_MINUTES`, `WEATHER_PHONE_PARTICLES`). A bad
value logs a warning at boot and is ignored. The server logs one `[weather]` line at boot (season,
period, weather, cover, the env overrides). Precedence, per field: the admin override beats an env force,
which beats the model and the date; `WEATHER_ENABLED=0` turns the model off (clear, no cover) but never
beats an explicit force.

**Admin override** (needs `ADMIN_TOKEN`, like every admin route; memory-only: gone at restart; applies to
every room at once):

```bash
# What is in force now (payload, env forces, admin override)
curl -H "Authorization: Bearer $ADMIN_TOKEN" https://<host>/api/admin/weather
# Snow for a screenshot: fields absent = unchanged, null = clear that field
curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" -H 'content-type: application/json' \
  -d '{"weather":"snow:0.8","cover":0.6,"festive":true}' https://<host>/api/admin/weather
# Back to the env forces / the model
curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" -H 'content-type: application/json' \
  -d '{"reset":true}' https://<host>/api/admin/weather
```

Fields: `weather` (`clear` / `overcast` / `snow` / `rain`, optionally `:0..1`), `cover` (0..1, clamped), `season`,
`festive` (true / false). Dev client only (never sent anywhere): `?snowCover=0..1` and `?festive=0|1` change
what is drawn, next to the existing `?weather=`; production screenshots use the server switches.

**Tests.** Every browser suite's server runs with `WEATHER_ENABLED=0 FESTIVE_FORCE=off` (`scripts/lib/server.mjs`),
so the suites stay deterministic in December, unless the suite sets either itself or the run has
`E2E_WEATHER=on` (then the harness's own `WEATHER_*` / `FESTIVE_FORCE` reach every server). `perf:baseline` pins
the same, so the committed reference stays comparable; `--festive on`, `--weather snow:1`, `--cover 0.6`
and `--tier high|phone|safe` measure a view under those conditions into `e2e-results/perf-<label>.json`
without comparing. `npm run e2e:weather` (`WEATHER_PORT` 2703) checks delivery, the admin override, a late
joiner, restart equality and `WEATHER_ENABLED=0` with a desktop and a Pixel 7 client.

### Winter lights (cycle 08w)

From **1 December 00:00 to 7 January 00:00 UTC** (the server decides: `festive` in its weather message,
`FESTIVE_FORCE=on|off` or the weather admin override instead of the date) the Town Square is dressed for
winter, the same for everyone:
- a **holiday fir about 7 m tall** (6 m tree on a low wooden deck over the fountain basin) with a spiral
  garland of coloured bulbs, parcels under it and a gold star on top;
- warm-white strands of bulbs between the five streetlights, and five strands (warm, red, green, gold)
  from just under the star to the streetlights, all at least 2.8 m above the ground;
- a ring of bulbs on the fountain's rim, a wreath with a red bow on each streetlight, and the flower cart
  as a holiday cart (two small firs, wrapped parcels).

The bulbs glow from dusk to morning with the town's clock (nobody can switch them off; the streetlight
toggles do not touch them) and show as small coloured glass by day; the tree is visible by day, and at
night its needles brighten with the lights (a vertex-colour lift, strongest next to the bulbs) so it reads
as a lit tree rather than a dark shape. Nothing
is solid or clickable: the tree, its deck and its star stand inside the fountain basin (already not
walkable), the strands hang above heads, and taps go to the fountain, the benches and the ground as
before. **The fountain still works:** "Touch the water" opens the same panel and counts as before; while
the tree stands the fountain hides its water curtains and jets and stage 3's floating crown (they would
run through the tree) and dims its stage-2/3 light (it sits inside the tree); the basin, the pool, the
rim and the stone tiers stay. Outside the period nothing is
drawn and nothing costs anything.

Cost: one bulb layer and one merged mesh (+ glow halos on High), no new shader program, no light, no
shadow caster; on Phone / Safe nothing appears until 2 s after the first frame, with every other bulb
(Phone) or about a third (Safe). Budget per tier and measurements: `docs/ideas/cycle-08w-decisions.md`
(Brief WL). The tree's shape lives in `client/src/world/festiveTree.ts`, shared with the buildable holiday
tree. Tests: `client/test/winterLights.test.ts`; browser suite `npm run e2e:winterlights` (port
`WINTERLIGHTS_PORT` 2705). Screenshots: `docs/screenshots/winterlights/`. Dev builds: `?festive=1|0`.

### Snow

(Cycle 08w, Brief SN: the server decides when it snows, every client only draws it. Client only: `client/src/world/{Snowfall.tsx,snowCover.ts}`, `env.ts`, `materials.ts`, `Terrain.tsx`.)

- **Falling snow:** soft flakes drift down around wherever you are looking while the server's weather is
  `snow`, fading in and out over the server's ramp (90 s). One draw call (a `Points` layer with its own
  small shader: the only new program), at most 2,400 flakes on tier High, 600 on Phone, none on Safe.
  It is never created in the world's first frame; on a phone not before 8 s after it, not while the
  graphics-mode memory holds a GPU fault from this session, and not when the server says
  `WEATHER_PHONE_PARTICLES=0`. Once made it stays (hidden when it stops), so snow starting or stopping
  never compiles anything. Settings → Display → **Falling snow** turns it off; Reduce motion halves it.
- **Snow on the ground:** after a while the ground turns white, grass and open ground first, the plaza and
  paths only lightly (trodden), steep slopes not at all. Done on the CPU by blending the terrain's vertex
  colours (in 1/32 steps, at most every 2 s, ≤ 3 ms of work per frame, one buffer upload per step): no
  shader, program or draw call is added on any tier. On tier High only, roofs, tree tops, benches and
  players' builds also gather snow on their upper faces (one uniform and a few shader lines, only while the page
  started at High and stayed there: after a step-down the new graphics context gets the plain shaders; on
  Phone and Safe every shader is byte-identical to before).
- **Sky:** pale fog, the sun a third dimmer, a little more sky light while it snows; `overcast` dims like
  a light haze. CPU only.
- **Visual only:** walking, jumping, building and where you can go do not change (e2e:snow check 5).
- Dev client only: `?weather=snow&weatherIntensity=0.6&snowCover=0.7` previews without a server payload
  (the `?weather=` override wins over the server's weather).
- Measured (headless SwiftShader only; no real phone): `perf:baseline --views town_square --weather snow:1
  --cover 0.6 --tier <t>` against the same run without the weather flags (2,000-piece mix, noon):
  High 687 → 688 frame calls, 53 → 54 programs; Phone 686 → 687 calls, 52 → 53 programs; Safe 400 → 400
  calls, 41 → 41 programs (triangle differences within ±0.2 %, the keepers' noise; points add none). In one
  page, Falling snow off / on changes the frame by exactly 1 call (`e2e:snow` check 1). Phone flakes appear
  8.0 s after the first frame; 600 at most (2,400 on High, none on Safe). Ground recolour: 41,607 vertices
  (18,626 on Safe), one pass 0.1-9 ms of CPU spread over frames, one upload per 1/32 step.
- Tests: `client/test/snow.test.ts`, `npm run e2e:snow` (port `SNOW_PORT`, 2704). Screenshots:
  `docs/screenshots/weather/`.

### The land through the year (cycle 09)

(Brief TW. `shared/src/weather.ts` `seasonPhaseAt`; client `client/src/world/{seasonLook.ts,Nature.tsx,MeadowDecor.tsx,Terrain.tsx,snowCover.ts}`.)

The island follows the real calendar, the same for everyone on the same day: the server puts a **season
phase** and its progress into the weather message (`phase`, `phaseProgress`), by UTC date —
`deep_winter` 1 Dec – 14 Feb, `late_winter` 15 Feb – end of February, `early_spring` March, `spring`
April – May, `summer` June – August, `autumn` September – November.

- **Deep winter:** no flowers in the snow (every wildflower, the flower bushes and the Cove Meadow's drifts
  are hidden), deciduous canopies bare-ish brown-grey, ferns as dead bracken, the grass and the tufts
  straw-coloured. **Late winter:** snowdrops. **March:** crocuses, then daffodils, the first fresh leaves.
  **April – May:** blossom in the oak, birch and fruit-tree canopies, the grass greening, the wildflowers
  back from mid-April. **Summer:** the island exactly as before. **Autumn:** gold and rust canopies,
  wildflowers gone by October, the grass drying, the canopies thinning by late November.
- **Forcing it:** `SEASON_PHASE_FORCE` (env table) or the weather admin override's `phase` field
  (`{"phase":"early_spring"}`, `"spring:0.2"`, or `null`); `SEASON_FORCE` / the admin `season` map to the
  middle of that season's main phase (winter → `deep_winter`). Precedence admin > env > the date, as for
  every weather field. With `WEATHER_ENABLED=0` and nothing forced the server sends no phase and the land is
  drawn as in summer (every browser suite's default). Forcing a phase changes neither the weather nor the
  snow.
- **Cost:** recomputed only when the phase or its 0.05 progress step changes (a few times a week), never
  per frame and never in the world's first frame: new instance colours (one upload per mesh), out-of-season
  flowers zero-scaled (one matrix upload per mesh), the ground's straw tint in the same CPU pass as the
  snow cover (≤ every 2 s, ≤ 3 ms of work per frame). Snowdrops, crocuses, daffodils and blossom are extra
  render-only instances of the existing flower and shrub templates, placed only inside each existing mesh's
  own bounding sphere and drawn only while in season: **no new mesh, material, shader program or draw
  call on any tier.** Extra instances: at most 3,000 on High, 1,500 on Phone, none on Safe (Safe still gets
  the colours and the hidden flowers). Measured in `e2e:seasons` (SwiftShader, no real phone): programs and
  frame calls unchanged across phase switches on High and Phone (median difference 0 over three paired
  switches each). High places about 2,250 extras (≈ 35–50 ms once, at build), Phone about 1,250 (≈ 15–30 ms);
  at most 1,200 (High) / 600 (Phone) are drawn at once, in March, adding about 110k triangles at the
  desktop test view (505k → 615k) and about 18k at Phone's spring view (451k → 469k). A phase switch takes
  under 1 ms on the frame it lands in.
- **Snow on straw:** the ground's colour is straw first, then snow at the cover's full amount (then RA's
  wetness in between), so straw never makes snowy ground less snowy: at the same cover it is as light as
  green ground, only slightly warmer (`seasonLook.test.ts`). How white the ground looks at a given cover is
  the snow cover's own curve (cycle 08w), unchanged here.
- **What to look for** (`docs/screenshots/seasons/`, desktop shots all from one spot between the Town Hall
  and the Café, by the island's densest snowdrop clumps; `snapshot().seasonLook.hot` lists where each kind
  is densest):
  - deep winter (`deep-winter-desktop.jpg`, `deep-winter-phone.jpg`): straw-coloured grass, dull olive
    canopies, not a flower in sight;
  - late winter (`late-winter-desktop.jpg`): the same, plus carpets of snowdrops (white heads on green)
    round the birch;
  - spring (`spring-desktop.jpg`, `spring-phone.jpg`): green grass, fresh light canopies with pink-white
    blossom, the wildflowers back;
  - autumn (`autumn-desktop.jpg`): gold and rust canopies, no flowers, the grass drying.
- Tests: `shared/test/seasonPhase.test.ts`, `client/test/seasonLook.test.ts`, `server/test/weather.test.ts`,
  `npm run e2e:seasons` (port `SEASONS_PORT`, 2718). Screenshots: `docs/screenshots/seasons/`.
### Snow play

(Cycle 09, Brief SF. Server: `server/src/snowplay/index.ts`; shared rules: `shared/src/snowplay.ts`; client:
`client/src/net/snowplay.ts`, `client/src/world/Snowballs.tsx`, the top-bar pill, the touch button.)

- **Both players opt in.** Snow play is **off by default** and per player: Settings → Controls & camera →
  **Snow play**, or, while snow lies, the small snowflake pill in the top bar (one tap toggles). A snowball can
  only be thrown between two people who both have it on; nobody else is ever affected. A snowflake after a
  name means only that this person has Snow play on. The choice is remembered in your browser and told to the
  server again on every join; the server keeps it with your session only (nothing is stored).
- **Throwing:** F on a keyboard, the round snowball button on a touch screen, or **Throw a snowball** on the
  player card. The server decides every throw at the moment it is thrown: snow must lie
  (`snowCover ≥ CONFIG.weather.snowmanMinCover`), both of you outdoors on the ground (not in a town building,
  not inside a built room, not upstairs), at most 12 m apart by the server's positions, with no town building,
  built room, wall or other tall solid piece (≥ 1.8 m) in between (benches, fences and crates do not block:
  snowballs arc). It flies in a soft arc and lands in a white puff with a "pff"; the person hit gets a light
  dusting for 2 s. No dodging, no physics, no points, no health, no winner, nothing stored.
- **Blocks:** no throw when either of you blocked the other; the refusal is the same neutral text as for
  someone who is not playing ("You can't throw a snowball at them right now."), so a block is never revealed.
  Beyond that, neither of you sees the other as playing (the server sends each player their own list of who
  is playing, without anyone in a block with them; a new block shows within a second), neither is ever
  offered as a target, and neither receives the other's throws (a throw is sent to everyone in the room
  except the people in a block with the thrower — so a throw at a third person is hidden from them too). A
  throw at another session of your own profile (a second tab) is refused as "nobody there".
- **Limits:** a chat-muted player cannot throw. At most 20 throws a minute, one every 1.5 s, and 6 a minute at
  any one person. The game itself never asks for more: the F key, the button and the card follow the same
  three limits (`createSnowballPacer` in `shared/src/snowplay.ts`) and show a brief "not yet" (the button
  dims, the card says "Not yet…", F says so once) instead of sending early, so ordinary play — however fast
  you press — is never refused and never counts against you. On the server only the 20-a-minute bucket's
  refusals count towards the automatic chat mute (a scripted flood is still muted); the 1.5 s and the
  6-a-minute refusals are refused quietly.
- **Invitation:** the first time a real snowball lands within 8 m of you while your Snow play is off (when it
  lands, not when it is thrown), one note: "Someone's playing in the snow — join in?" with **Snow play on**
  and **Not now**. At most once per browser, ever: not again after "Not now", after switching Snow play on
  and off, after a reload or in another tab. On phones it sits at the left of the note area, clear of the
  camera buttons, and its buttons only answer a tap that started on them.
- **Gazette:** when, within 10 minutes at one place, at least 3 different people threw and at least 3
  different pairs of people threw at each other (A→B and B→A are one pair), World Memory records once "A
  snowball fight broke out at {place}: {count} people." (the place and the count only, never names; at most
  once an hour per place; throws at no named place do not count).
- **Cost:** one instanced mesh (≤ 16 snowballs, puffs and flakes) with the existing solid material, created at
  the first throw a page sees (never in its first frame): +1 draw call while anything flies, no new program,
  no shadow caster. The pill and the button are DOM.
- `SNOWPLAY_ENABLED=0` turns it off (every throw refused, pill and button hidden).
- Tests: `shared/test/snowplay.test.ts`, `server/test/snowplay.test.ts`, `client/test/snowballButton.test.ts`,
  `npm run e2e:snowplay` (port `SNOWPLAY_PORT`, 2720; the suite's server runs with `SEASON_FORCE=winter`,
  `WEATHER_FORCE_COVER=0.6` and an `ADMIN_TOKEN`, plus `WEATHER_FORCE=clear` and `FESTIVE_FORCE=off` so the
  frame is the same every run; `SNOWPLAY_SHOTS`, `SNOWPLAY_CLIENT_DIST`). The suite uses two debug queries,
  `query('snowballThrow', target)` (the card's client path) and `query('snowballForge', payload)` (a raw
  `C2S.snowball` from the page's socket), to show that the server refuses what the UI would not offer.

### The snow yeti

(Cycle 09, Brief YT. Server: `server/src/yeti/index.ts`; shared rules and waypoints: `shared/src/yeti.ts`;
client: `client/src/net/yeti.ts`, `client/src/world/Yeti.tsx`, `client/src/world/yetiMesh.ts`.)

- **One shy, white yeti** wanders the wild parts of the island in winter: the Woods, the slope out towards
  The Unknown and the Cove Meadow. It is a **creature of the world, never a player**: it is in no player list
  or count (the "here" pill, `/api/health`, the today card, admin players, door presence, gatherings, the
  fountain), not on the map, never in the Gazette or World Memory, and it cannot be chatted to, whispered,
  befriended, blocked or reported. Its label is a creature label: italic "Snow yeti" with a small "wild"
  badge and no colour dot, shown within 18 m, never through a roof, and behind every person's label.
- **The server decides everything.** One yeti per server process, stepped twice a second from the room ticks;
  every client gets the same leg (from, to, start, end), facing and mood (`S2C.yeti`) and draws it at
  `yetiPoseAt(payload, serverNow())`, so everyone sees it in the same place, including after a join or a
  resync. It walks straight legs between 20 waypoints (two of them dens) at 1.3 m/s, rests 30–90 s at rest
  spots off the paths (open ground with nothing usable within reach of anyone close enough to wave at it,
  so its "Wave" prompt is never a coin toss with a sign or a lantern), and checks each leg against built pieces first: it never comes within 3 m of a
  piece, never enters a town building or anyone's home, and has no collider (you walk through it). If every
  way from where it stands stays blocked for 10 minutes it sinks into the snow and rises at a clear den.
  Nothing about it is stored: after a restart it rests at a rest spot chosen from the hour.
- **When:** in winter while snow lies or falls; it walks back to a den and sinks into the snow when winter
  ends or the snow is gone (and it is not snowing). The two rules the owner has not yet confirmed are single
  constants in `shared/src/yeti.ts`: `YETI_RULES.winterOnly` (presence) and `YETI_RULES.flurryBack` (below).
- **What it does:** when you come within 7 m it stops and turns to look at you for 3 s (at most once a minute
  per person, once every 20 s overall). Wave at it (E, the action button, or a tap on it): it waves back if
  you are outdoors within 12 m and it has not just answered (4 s between any two answers, 20 s for you). The
  first time it waves back while you are within 6 m, a **Tuft of yeti fur** drifts down into your Things
  (once per profile, ever; nothing else). With [Snow play](#snow-play) on you can throw a snowball at it: it
  startles and shakes the snow off, and kicks a harmless flurry of snow back at the thrower only (if within
  10 m; at most one flurry every 15 s). It never throws first, never at anyone else, and none of this counts
  towards a Gazette snowball fight. Every wave is validated and rate-limited by the server (3 at once, then
  one per 5 s per profile; repeated limit hits count towards the automatic chat mute as everywhere, but a
  player's own client never sends faster than that, so pressing E again and again only shows "Not yet").
- **Cost:** a fixed small step per server tick whoever is on, and one ~250-byte message per new leg or mood.
  On a phone: one mesh (≤ 500 triangles, the existing solid material, no shadow), created no earlier than 8 s
  after the first frame and only once it is out: 1 draw call, no new shader program; for a wave the mesh
  swaps to a pre-built pose of the same triangles with its right arm raised overhead. On desktop: body and
  waving arm (≤ 900 triangles, 2 draw calls, shadow) plus its last 24 footprints in the snow (1 instanced
  draw call).
- Admin (with `ADMIN_TOKEN`): `GET /api/admin/yeti` (its payload, force, waypoint, stranded, last wave, and `cost`: µs per
  tick hook call and per state-machine step, memory-only; the GET changes nothing);
  `POST /api/admin/yeti { "force": "on" | "off" | null, "goTo": "<waypoint id>", "resetCost": true }`
  (memory-only; `goTo` sinks it where it is and raises it at that waypoint; an unknown id is a 400;
  `resetCost` must be exactly `true` and zeroes the cost counters after the answer, which carries them as
  they were, for a measurement window).
- Waving is limited on both sides with the same shared numbers: the server's per-profile bucket
  (`CONFIG.rateLimits.yeti`) and its gaps, and a client mirror (`yetiWaveWaitMs`) that sends nothing while
  the last wave is unanswered, the yeti is busy or in a gap, or the bucket would be empty; the prompt then
  says "Not yet". Only an empty bucket is a moderation strike, so mashing E never mutes a real player's chat.
- `YETI_ENABLED=0` turns it off; `YETI_FORCE=on|off` overrides the season rule. The e2e harness starts every
  suite's server with `YETI_ENABLED=0` unless the suite sets it or the run has `E2E_YETI=on`.
- Tests: `shared/test/yeti.test.ts`, `server/test/yeti.test.ts`, `client/test/yetiClient.test.ts`,
  `npm run e2e:yeti` (port `YETI_PORT`, 2721; `YETI_ENABLED=1 YETI_FORCE=on SEASON_FORCE=winter
  WEATHER_FORCE_COVER=0.6`, `WEATHER_FORCE=clear`, `BUILD_RANGE=400` and an `ADMIN_TOKEN`; `YETI_SHOTS`,
  `YETI_CLIENT_DIST`). Screenshots: `docs/screenshots/yeti/`.

### Rain (cycle 09)

(Brief RA, stage 1: spring showers. `shared/src/weather.ts`, `server/src/weather`, client
`client/src/world/{Snowfall.tsx,snowCover.ts,env.ts,Terrain.tsx}`, `client/src/audio/rain.ts`.)

- **The server decides, the same for everyone.** Rain comes from the season tables like every other
  weather (rain fronts: spring 30 %, summer 8 %, autumn 20 %, winter none); inside a rain front each 30-minute slot is a **shower** or a dry spell: a slot is dry (sent as
  `overcast`) when its own hash draw is below `CONFIG.weather.showerDryChance` (0.35). Winter is
  unchanged to the byte (its table has no rain). `RAIN_ENABLED=0` sends every rain slot as `overcast`.
- **Wet ground.** The server replays the last 12 hours of slots: rain wets the ground at
  `2 × intensity` per hour, anything else dries it at 0.67 per hour (about 1.5 hours from soaked to dry),
  clamped 0..1 and sent as `wetness` in steps of 0.05 (only while above 0). A forced rain (env or admin)
  wets and dries the same way from the moment it is forced.
- **What you see.** Rain falls in the same layer as snow (one `Points` draw, the same shader with a
  `uRain` switch: thin fast streaks instead of flakes; switching between snow and rain never compiles
  anything), at most 2,400 streaks on High. **Phones draw no streaks unless `RAIN_PHONE_PARTICLES=1`**
  (then at most 600, not before 8 s after the first frame); Safe never. Every tier shows rain by the
  **wet ground** (darker and a little bluer, the plaza and paths most; the same CPU colour pass as the snow
  cover, no shader or draw call), a **grey, misty sky** (CPU only) and the HUD weather chip ("Light rain",
  "Rain", "Heavy rain"). Settings → Display → **Falling snow and rain** turns the streaks off.
- **What you hear.** A soft rain hiss on the ambience bus while it rains, muffled indoors, silent when it
  stops (Web Audio noise, no sound files).
- **Visual only.** Walking, jumping, building and where you can go never read rain (`e2e:rain` check 5).
- **Phone readings** say what was falling while the frames were measured (`precip`).
- Measured (headless SwiftShader, `perf:baseline --views town_square --tier <t>` with and without
  `--weather rain:0.8`, 1,982 pieces; no real phone): Phone, streaks off (the default) 565 → 566 frame
  calls, 2.391M → 2.397M triangles, 52 → 52 programs; Phone with `RAIN_PHONE_PARTICLES=1` 567 calls,
  2.400M triangles, 53 programs (the layer's one); Safe 309 → 309 calls, 1.170M → 1.171M triangles,
  41 → 41 programs (call and triangle differences are the walking keepers' noise). One canvas, one WebGL
  context: rain adds none. In `e2e:rain`, the streaks off / on change the desktop frame by exactly 1 call.
- Tests: `shared/test/showers.test.ts`, `shared/test/weather.test.ts`, `server/test/weather.test.ts`,
  `client/test/rain.test.ts`, `npm run e2e:rain` (port `RAIN_PORT`, 2719; five checks, three server starts
  for the phone switches). Screenshots with `RAIN_SHOTS=docs/screenshots/rain`.

## Moderation and admin

Players can mute, block (server-enforced, persisted, manageable from Settings) and report other
players (reports include recent chat as evidence). Chat is sanitized and profanity-masked;
repeated rate-limit abuse triggers an automatic temporary chat mute.

With `ADMIN_TOKEN` set, send `Authorization: Bearer <ADMIN_TOKEN>` (or `X-Admin-Token`):

| Route | Purpose |
|---|---|
| `GET /api/admin/reports?limit=50` | player reports |
| `GET /api/admin/sanctions?active=1` / `POST /api/admin/sanctions` `{profileId, kind: 'chat_mute'\|'ban'\|'build_ban', minutes?, reason}` / `DELETE /api/admin/sanctions/:id` | sanctions (timed or permanent; `build_ban` = may play and chat, may not build) |
| `POST /api/admin/kick` `{profileId? , sessionId?, reason?}` | disconnect a player now |
| `GET /api/admin/players` | who is online |
| `POST /api/admin/gazette/compile` `{periodStart?, periodEnd?}` | compile a Gazette issue now (from real events only) |
| `GET /api/admin/notes?board=&limit=` / `DELETE /api/admin/notes/:id` | notices, guest-book and tide-log entries (moderation) |
| `GET /api/admin/build/pieces?owner=&limit=` | placed pieces, newest first (owner, kind, position, sign text) |
| `DELETE /api/admin/build/pieces/:id` | remove a piece and everything resting on it (owners get a notice) |
| `DELETE /api/admin/build/profiles/:profileId` | remove every piece a profile owns |
| `GET /api/admin/build/stats?bench=1&reset=1` | piece counts, validation timing, event-loop delay, snapshot size |
| `GET /api/admin/build/nature?profile=` | cleared bushes / rocks: who cleared what, when |
| `DELETE /api/admin/build/nature/:id` | make one cleared bush / rock grow back now |
| `DELETE /api/admin/build/nature/profiles/:profileId` | restore everything a profile cleared |
| `GET /api/admin/disk` (`?dryRun=1`) | how full the volume is, the database's size, rows and oldest row per table, the tidy-up settings and last run; `dryRun=1` (only `1`) adds what tonight's tidy-up would delete, deleting nothing |
| `GET /api/admin/backup` | the whole world as `elsewhere-<UTC yyyymmdd-hhmm>.tar.gz` (built-in database only; 501 on Postgres: use `pg_dump`; 409 while one runs; 429 within 10 minutes of a completed one (a failed dump does not count); 503 when free memory is short; a download not finished within 5 minutes is cut off) |

Players report a built piece (e.g. a rude sign) with the remove tool → Report on someone else's
piece; it goes through the normal report flow against the builder's profile, with the piece and its
text as details.

| `GET /api/admin/moderators` | `MODERATOR_PROFILES` with each id's validity, and the newest 200 moderator audit entries |

**Disk and backups (cycle 09, Brief DW).** Nothing in the game links to these two routes; only the admin token
opens them (a player's session token gets 401).

```sh
curl -H "Authorization: Bearer $ADMIN_TOKEN" "https://<your-app>/api/admin/disk"
curl -H "Authorization: Bearer $ADMIN_TOKEN" "https://<your-app>/api/admin/disk?dryRun=1"   # + wouldPrune, deletes nothing
curl -fOJ -H "Authorization: Bearer $ADMIN_TOKEN" "https://<your-app>/api/admin/backup"      # saves elsewhere-YYYYMMDD-HHMM.tar.gz
```

The backup is a consistent copy of the PGlite data directory, made while the database holds its query lock
(queries wait for the few seconds it takes; the game keeps running). The files are read with streaming reads and
compressed as they go, so the server holds only the compressed file in memory (225 MB of data: about 97 MB);
each attempt logs `[backup] <ok|refused reason> <bytes> <ms>`. **The file is every player's data** (password
hashes, letters, sanctions, reports, notes): keep it private. Restoring is in `docs/DEPLOY.md`; `npm run
check:restore` proves it locally. The tidy-up runs nightly at 04:00 UTC in batches of 500 rows, 50 ms apart,
and only ever deletes the two things in `PRUNE_TRIVIA_DAYS` (off by default) and `PRUNE_SESSIONS`.

There is no admin web page: the admin tools are these REST endpoints, and moderators listed in
`MODERATOR_PROFILES` can also moderate from inside the game with their own account (below).

### Moderating from inside the game (Brief MO)

Profile ids listed in `MODERATOR_PROFILES` (each a **registered** account; a listed guest is not active until it registers) get, while
playing, a **Moderator** row on other players' cards (*Mute 1 h* / *24 h*, *Remove from the island*, *Stop
building* 24 h / 7 days, *Ban* 24 h / 7 days / for good — a ban and a building ban need a reason of 3-200
characters — and *Remove their N pieces*), **Remove (moderator)** on someone else's piece with the remove
tool, and a **Moderation** section in Settings (the 50 newest open reports with their evidence and a
*Close* with an optional note; active sanctions with *Lift*). Every action takes two taps. No token is
typed on the phone: the moderator uses their normal session.

- The server decides each action from the acting session's own profile (listed, registered in the room and
  in the database, with a live registered session) — never a client flag. A moderator cannot target
  themselves or another moderator. Rate limit: `CONFIG.rateLimits.mod` per profile.
- Actions reuse the admin code (sanctions with `createdBy: 'mod:<id>'`, kick, piece removal with the owner
  notice, note removal). Closing a report sets `status = 'closed'` and appends
  `[closed by moderator <name> <ISO time>: <note>]` to its details. `removePieces` is refused above 2,000
  pieces (use `DELETE /api/admin/build/profiles/:profileId`).
- Every action a valid moderator attempts, refused ones included, writes one log line
  (`[mod] <moderatorId> <action> <target> ok|<reason>`) and one audit entry in a `world_kv` ring (20 × 50 =
  the last 1,000; a moderator's flood of rate-limited refusals is sampled, one per profile per 10 s). Anyone
  else's refusal (`not_moderator`, or a non-moderator's `rate_limited`) is a log line only, at most one per
  profile per 10 s, and writes nothing to the database, so a flood of guests cannot push real moderator
  actions out of the ring. A reason over 200 characters is refused (`reason_required`), not truncated. Read it with `GET /api/admin/moderators`. Nothing reaches World
  Memory or the Gazette.
- **Becoming a moderator:** Settings → You → *Your island id* → Copy, then
  `fly secrets set MODERATOR_PROFILES=<id>` (several: comma-separated). The server restarts (a few seconds'
  disconnect); the boot log says `[mod] 1 valid moderator`. To remove one, set the list without it.

## Temporary assets

Everything visual and audible is generated in code and intended to be replaced by authored assets:

- Terrain, island outline, paths, water, sky (procedural geometry and shaders).
- Buildings, fences, props, benches, lamps, fountain, arch and rune stones (primitive geometry).
- Building interiors: walls, floors, furniture (counters, shelves, tables, chairs, piano, lectern,
  workbenches, kiln, beds, hearths, boats…), wall pictures and pendant lamps (primitive geometry,
  `client/src/world/arch/walkin.ts` + `furniture.ts`). House 3 is the walk-in Post House (pigeonhole
  wall and post counter, 1,990 triangles together; writing desk, parcel shelf; the "Post House"
  hanging sign is a painted label in the sign atlas); houses 4-5 are closed "future homes".
- Trees, bushes, rocks, flowers (seeded procedural geometry).
- Characters, hair, outfits, accessories, faces and their animations (procedural toy characters).
- All audio: music, ambience beds and every sound effect (Web Audio synthesis, `client/src/audio/`).
- UI icons (inline SVG) and illustrations. The display font is the bundled Fraunces webfont (OFL).

## Future features

Labelled "Planned" in the UI (Home panel), not implemented:

- Building your home with friends (helpers invited by the owner).
- Decorating the walk-in homes' interiors (player building is outdoors, on open land).
- Buying building pieces (economy): building is free for now.
- Shops and trading between players (the General Store's till).
- A gentle currency earned by being around (economy). Until then the store's curiosities and the
  café's drinks are free ("on the house, for now").
- Rain: the weather model has it (spring, summer and autumn fronts), but it is switched off
  (`CONFIG.weather.rainEnabled: false`: a rain front is sent as overcast) and no client draws it yet.
- More world characters: the four keepers are the only ones; they stay in their buildings and do
  not hold conversations.

## Not verified / known limitations

These were not checked, or were checked only in a limited way:

- **Cycle 09 (Brief LO, cycle 08 leftovers):** checked only in headless Chromium (Pixel 7 emulation and a desktop
  page, synthetic CDP touches), not on a real phone or in WebKit / iPhone Safari. *Second tap on an opening card:*
  the cause was the card's 380 ms slide-in (40 px): a quick second tap met the card's background, or went down and
  up on different elements so its click landed on their common parent, not on the button. The follow-up-click
  swallow was not the cause (keyed to the opening pointer; the second finger's click always passed). Fix: the
  player card's entry animation is 140 ms (`ui.css` `.sheet--player`); a tap within those 140 ms can still miss,
  by design. *Label shields:* name labels (speakers' too; bubbles are not affected) are hidden where they
  intersect an element marked `data-label-shield` (today only the readings prompt), read at most every 250 ms, so a
  label can overlap the prompt for up to 250 ms while it moves. *Readings second offer:* shown and expiring in a
  real browser over two visits, and no third over a third visit of 60 s (`e2e:readings` check 6). *Load scripts:*
  they join with real session tokens and honour every 429 (no limit is loosened); a first run against a fresh server
  takes about 2.5 minutes for 40 guests. `build-scale.mts` starts its own fresh server each run, so it recreates its
  guests every time.
- **Cycle 09 (Brief VR, "Elsewhere was updated"):** checked only in headless Chromium (desktop and Pixel 7
  emulation at nine phone sizes). Not seen in WebKit / iPhone Safari: whether `import.meta.url` there names
  the entry chunk (expected; the page's own entry `<script>` tag is the second source, and if neither yields an
  id the pill simply never shows; unit-tested in `client/test/buildInfo.test.ts`), and the top bar's layout. The
  one-row top bar was measured with this machine's clock format and English words; a longer clock format or
  translated labels were not tried. A real deploy on Fly was not tried here (restarts of a
  local server with `BUILD_ID` stand in for it).
- **Cycle 09 (Brief DW, disk watch and backups):** checked only on PGlite (`server/test/housekeeping.test.ts`, on
  `memory://` and a temp-dir database, and `npm run check:restore`, port `RESTORE_PORT` 2722, on this machine's
  disk). Not run against a hosted Postgres: `pg_database_size`, the pruning SQL and the counts on `pg` (the backup
  is refused there by design). Not run on Fly: the volume line from `statfs` of `/data`, a backup and restore of
  the live world, `os.freemem()` inside a 1 GB Fly machine, and a download over Fly's proxy.
- **Cycle 09 (Brief TW, the land through the year):** checked only in headless Chromium on SwiftShader
  (desktop, Pixel 7 emulation, the Safe tier) with forced phases; not on a real phone or in WebKit, and no
  real date boundary was watched passing (the date logic is unit-tested). Draw cost is measured as programs,
  draw calls and triangles, not as frame time on real hardware.
- **Cycle 09 (Brief SF, snow play):** checked only in headless Chromium (desktop and Pixel 7 emulation,
  SwiftShader) with synthetic touches and protocol clients. Not verified: the snowball button's reach and
  comfort next to the jump and action buttons on a real phone, WebKit / iPhone Safari (the top-bar pill's
  layout, the button), real snowball fights among real players and whether the Gazette line ever fires
  (needs people). Known limit: the Gazette line needs 3 different profiles, and guest profiles are free, so
  a single person with three guest profiles (three browsers) could trigger the anonymous line (the same
  exposure as gatherings; the line carries no names). The client's pace mirror is per page: one person
  throwing from two tabs of the same profile shares one server allowance and can be refused for pace.

- **Cycle 08 (Brief RS, resync after an automatic reconnect):** letters waiting, home-helper invitations and your
  menu's order counts (and a missed order note, shown once) come back right after a same-session reconnect;
  checked by `server/test/resync.test.ts`, `client/test/menuNoteDedupe.test.ts` and `npm run e2e:resync` (port
  `RESYNC_PORT` 2714, a TCP proxy on `RESYNC_PROXY_PORT` 2724 cut in front of a headless desktop Chromium page).
  Not tried: a real phone's network drop (Wi-Fi to mobile data, a tunnel), WebKit. Still lost in a drop (listed in
  ARCHITECTURE "Reconnection", not fixed): an open guest book's live updates, one-off notices, chat lines and
  the "your drink is finished" line. A drop longer than the 20 s grace is a fresh join, which sends everything.

- **Moderating in-game (Brief MO):** the Fly secret flow (`fly secrets set MODERATOR_PROFILES=…` restarting the
  machine) and a moderator acting from the owner's real phone on the live world; the report-closing SQL on a hosted
  Postgres (`DATABASE_URL`; run only on PGlite here); WebKit / iPhone Safari layout of the Moderator row and the
  Moderation section; the Copy button's clipboard on a real phone (falls back to selecting the id). Supabase-only
  accounts count as moderators without the live-session check (they have no session rows).
- **Cycle 08 (Brief AR, arrival):** the hint, the today card and the keep-place note were checked only in
  Chromium's Pixel 7 emulation (and 390x844 / 844x390) and a desktop page: not on a real phone, not in WebKit /
  iPhone Safari, not with real safe-area insets, not on phones shorter than 844 px (there the box is capped
  in height and scrolls, by design, untried). The visitors count ran only on PGlite here (the hosted-Postgres
  path uses the same `COUNT(*)` query, untested).
- **Cycle 08 (Brief JB):** the jump button was checked only in Chromium's Pixel 7 emulation (and 390x844 /
  844x390, and since the JB follow-up 2 at 360x800, 393x851, 412x915, 800x360 and 915x412 too) with synthetic
  touches: not on a real phone, not in WebKit / iPhone Safari. Its reach and comfort for
  a thumb, and how it lays out with real safe-area insets, are not verified.
- **Cycle 08 phone readings (Brief PR):** checked only in headless Chromium (SwiftShader, desktop and Pixel 7
  emulation). Not verified: the values and chip name a real phone reports (no real device here), Firefox's and
  Safari / WebKit's renderer strings and timer resolution, and the prompt's layout on WebKit.
- **Cycle 08 Brief QL (leftovers):** roof taps, the intro tap guard, House 4's pocket and the one-context
  phone tier are checked by `client/test/roofPick.test.ts`, `introTap.test.ts`, `house4Pocket.test.ts`,
  `gfxTier.test.ts` and `e2e:leftovers` (desktop Chromium and Pixel 7 emulation, SwiftShader). Nothing ran on a
  real phone or in WebKit (Safari's touch timing for the 350 ms intro guard, a real GPU's context limit). House
  4's pocket (two nav-grid cells between the cottage, its garden fence and mailbox, open in the shared collision
  but cut off on the grid by the no-corner-cutting rule) is fixed client-side: a route from such a pocket first
  steps out onto the open ground (`navigation.ts` `findGroundPath`); no collider or fixture changed. A roof
  tap's stop faces the door because the walk ends heading to it (no turn is added): measured once on the Café
  (cos 0.86). From the default view House 5's roof hides part of House 4's gravel path, so a tap there now walks
  to House 5's door (by design: turn the view to tap the path). One exception to "roof = the building": a ray
  over a built roof whose ground point is inside *another* built room (a hut behind it, reached through its
  doorway, as `e2e:built-interiors` check 8 taps) still walks into that room, as before.
- **Cycle 08 (Brief FT, flaky tests; QA notes):**
  - *`e2e:menu` check 5 (the phone double-tap left the shop, about 4 runs in 9).* Logged in 2 failing runs of 6 at
    load averages 25-36 on the 4-core build machine: the two `touchscreen.tap` calls reached the page 343 ms and
    863 ms apart by the pointer events' own times (0.3-1.5 s over the 6 runs), past the used-tap guard's 300 ms, and
    the page handled the second tap 0.9-1.2 s after it happened, when the menu sheet the first tap opened was already
    re-framing the camera (its focus shift easing from 0 to -136 px): the same screen point had become the ground
    outside. Fixed in the product (`input.ts` `UsedTapGuard`: its own `USED_TAP_GUARD_MS` = 600 window, the jump's
    300 ms unchanged, and a second tap near the used one is also dropped while the camera eases from a re-frame that
    began after it) and in the test (both taps sent back to back with a person's event times, the second touch
    400 ms after the first lift: `scripts/lib/phone.mjs` `touchDoubleTap`). Unit cases in `tapTiming.test.ts`. On a
    real slow phone the event times are the finger's, so only the window and the re-frame rule matter there; not
    tried on a real phone.
  - *`e2e:glaze` ("could not use station_workshop_kiln: not on screen", reported about 1 run in 3).* Seen in 3 of 36
    instrumented runs at 1-minute load averages 4-26 (failures at 8.6, 21.7 and about 22; none in 16 earlier runs). A
    works at the anvil about 2.1 m from where B ends up near the kiln, and players are targeted within 2.2 m, so the
    phone's round action button (96 px, bottom right) can show "Say hi" to A. `scripts/lib/phone.mjs` `hop()` tapped
    its point even when it was not on the canvas (after moving it up 40 px), and B's last hop taps towards the kiln
    fell inside that button, which comes and goes with the prompt. With "Say hi" up, the pointer down opened A's
    player card, and the same touch's click (about 120 ms later) landed on the card's Whisper button, now under the
    finger, which opened the chat sheet over most of the screen; every later kiln aim point was on the chat. Fixed in
    the test: `hop()` taps only a point on the canvas and, on a phone, clear of the action button's zone, else walks
    with the keys as it already does when stuck; with `E2E_DIAG=1` `useThing` logs the button's text and box on each
    try and a page-side log of taps, keys and chat changes. **Product defect, reported, not fixed** (outside this
    brief): a tap on the phone action button that opens a player card also presses whatever card button lands under
    the finger (here Whisper): one tap, two actions (seen with emulated touch in Chromium; not tried on a real phone).
    **Fixed afterwards (JB follow-up):** the touch controls still act on pointer down, and that pointer's follow-up
    `click` (until 600 ms after the lift) is now swallowed before the page sees it (`client/src/player/followUpClick.ts`
    `swallowFollowUpClick`, for the action and jump buttons); checked by `e2e:jumpbutton` check 6 (it failed on
    the build before the fix: at 844x390 one tap left the chat open with a whisper target) and
    `client/test/jumpButton.test.ts`. Not tried on a real phone or in Safari.
    **Same defect on world taps (JB follow-up 2, from QA):** a finger tap on another player opens the card on the lift,
    and the same touch's click then pressed the card button under the finger (QA: a moderator's tall card, "Dance
    together"). Every touch / pen world tap (player card, interactable panel, build piece, door / walk) now swallows its
    own follow-up click (`swallowWorldTapClick` in `PlayerSystems.tsx`'s tap handler); a mouse click is unchanged.
    Checked by `e2e:jumpbutton` check 7 (on the build before the fix 10 of 10 taps also pressed the card's Greet and
    sent a reaction; the A-frame part did not reproduce there — the menu's peek sheet is not under the finger yet
    when the click arrives — so the interactable path rests on the shared handler and its unit tests). Not tried on
    a real phone or in Safari.
   
  - *`client/test/buildableOverlay.test.ts`, "cold rebuild under 25 ms".* Two causes, measured: wall-clock on a shared
    machine (at load 25-40 a ~15 ms rebuild takes 50-270 ms of wall time), and the order of the file: once the shared
    predicates have run over a set of points on their own (the other tests' reference points), V8 runs
    `computeOverlay` about 3x slower for the rest of the process (~11-15 ms CPU before, ~35-50 ms after, same code).
    The test now checks the rebuild's work exactly (`OverlayCache.stats`: cells, terrain samples, zone and plant
    tests, cold and after a 1.2 m step) and its time relative to a fixed reference loop in process CPU time, measured
    when the file loads; 25 ms is asserted only with `PERF_STRICT=1`. 50 of 50 runs green with four busy-loop burners;
    a rebuild made 3x slower fails it. The full `npm test` still has tests that time out at vitest's 5 s under heavy
    load (shared terrain / meadow / margins / helpers / roof outline, `client/test/mapLabels.test.ts`); not in this
    brief.
- **Cycle 07 (QA notes):** the four indoor click / tap defects QA found are fixed (client only; see
  ARCHITECTURE "Indoor clicks"): (1) a tap inside a house on a stone foundation now lands on the tapped spot
  of its floor (`pickStorey` tests ground-storey floor tiles too), and a tap on its far floor stays in the
  room; (2) a wall menu board (any thing hung on a built wall) is clicked or tapped on the chalkboard itself
  (a pick anchor at the board's centre, and the indoor ray meeting the board uses it); (3) on a phone, the
  second tap of a double-tap on something a tap just used is dropped, so a double-tap on a menu board opens the
  menu and leaves you in the shop; (4) perched on a table indoors, a tap on the floor just in front of it
  walks down to it (the room is measured from its floor, not the tabletop). Checked by
  `client/test/indoorClick.test.ts`, `e2e:helpers2`, `e2e:ladder`, `e2e:menu` check 5 and `e2e:jump` check 5.
  In `e2e:menu` check 5 all 9 board face points are the board on a computer; on the phone 7 of 9 (two points of the
  top row are not on the canvas in that view, so cannot be tapped). The browser walk helper
  (`scripts/lib/browser.mjs` `hopToward`) and `e2e:upstairs`'s ground-storey taps now aim at the floor's top,
  not the ground under it (they relied on the old behaviour). Not run: `e2e-player`, `e2e-ui`, real phones, WebKit, real Postgres.
- **Cycle 06 (QA notes):** Cove Meadow's gateposts and lanterns do not collide (`MEADOW_DECOR_SOLID` is
  off: switching it on also changes the stairs' recorded ground-movement fixture, so it waits for a
  decision; backlog). Stairs stage 2a only: one flight per tap-to-move route, no sitting upstairs, no
  helper stairs, the overlay, map and name prompts are ground-level (backlog: stairs stage 2b). A
  flight from storey 1 to 2 is drawn up to its landing (fixed in QA) but was checked by unit test only,
  never in a browser. The glaze night screenshots are the builder's (the daytime and swatch shots were
  retaken at full quality). `e2e-player` (opt-in) fails one timing check in about one run of three when
  the machine is busy (also on the cycle 05 tree). The workshop age rule (`WORKSHOP_MIN_PROFILE_AGE_MINUTES`)
  raises the cost of farming the glazes with fresh guests but does not prevent it.
- **Cycle 05 (QA notes):** helpers can rarely place ground-floor pieces, because most player houses stand on
  stone foundations and stage 1 refuses helper ground pieces there (helpers stage 2); L roofs have straight
  slopes and the outer valley reads oddly on unequal wings; Cove Meadow is bare (stage 2); the meadow coast
  shows a faint straight foam line at the north join and a darker shallow patch at the south tip (cosmetic,
  fixed in cycle 07, render-only: `docs/screenshots/meadow/coast-*`); roof-aim responsiveness in a dense compound of L houses was not measured; signing a home
  guest book through a wall is refused by the server (tests) but the refusal was never shown in a browser; a
  cycle 05 pre-change data dir (9b9fe42: pieces on flat and sloped ground, cleared trees, a pinned home,
  letters) loads unchanged on the cycle 05 server and migrates to 1-7 (checked once by script, and by
  `e2e:combined` 6b).
- **Real Postgres and Supabase were never run.** Only the embedded PGlite path was exercised (all
  tests and e2e runs). The `pg` driver path, the Supabase pooler and **Supabase JWT verification**
  (HS256 and JWKS) have unit coverage at most and were never run against a real database or a
  real Supabase project.
- Supabase/`sslmode=require` connections are made with TLS certificate verification disabled.
- **Frame rate** was only measured under headless Chromium with software WebGL rendering, never on
  real desktop or mobile GPUs. Mobile was tested by Chromium device emulation (Pixel 7), not on
  physical phones or Safari/WebKit.
- **Audio was verified by inspecting the Web Audio graph** (context state, bus gains, sfx
  counters), never by listening.
- **The online count is per room instance**: with more than 50 players there are several
  instances and each shows its own count.
- **Rain (Brief RA) was only seen under headless SwiftShader and Pixel 7 emulation**: the streaks, the wet
  ground and the rain sound were never looked at or listened to on a real phone or GPU (the rain bed was
  checked through the Web Audio graph and unit tests only). Phone rain streaks are off by default
  (`RAIN_PHONE_PARTICLES`); their cost on a real phone is not measured.
- **Menu boards (Brief MN):** no currency exists; charging prices would need one (owner decision, D4).
  Orders are free and prices are display text only. The orderer's item name is shown only to the orderer
  (and counted in the builder's tally); others see only the cup or parcel in hand.
- **Gazette, mail, profiles and moderation are not partitioned per world instance**: all room
  instances share one Gazette, one set of mailboxes and one profile/sanction store.
- **Load:** `scripts/load-clients.mts` was run once on the development machine (4 cores) against a
  production build: 40 and 50 headless protocol clients (no rendering) random-walking at 15 Hz for
  25-30 s joined in about 0.6 s, with 0 movement corrections; the server used about 7% of one
  core and about 465 MB RSS (mostly PGlite) with 50 clients. Clients and server shared one machine
  and one network; there was no test with 20-50 real browsers on real hardware or over a real
  network. Since cycle 09 (Brief LO) the clients join with guest session tokens under the production limits: 40
  clients took about 151 s to join against a fresh server (30 guest-creation 429s honoured) and about 3 s from the
  token cache, 0 corrections.
- The Docker image was built and run once in the development sandbox, but only with build-time
  proxy/CA settings injected into a scratch copy of the Dockerfile (the sandbox's network needs
  them) and with the base image pulled from `public.ecr.aws/docker/library/node:22-bookworm-slim`
  (`--build-arg NODE_IMAGE=...`) because Docker Hub rate-limited the pull. In that run: the
  container refused to start without `SESSION_SECRET`, ran as uid 1000 (`node`), served the client
  and passed `scripts/smoke-two-clients.mjs`, and a guest token resumed the same profile after
  `docker restart` with a named volume on `/data`. The unmodified Dockerfile was not built end to
  end. The image is about 640 MB (client runtime packages stay in `node_modules`).
- Horizontal scaling across processes/machines is not implemented.
- On a narrow phone screen a world-event toast can briefly overlap the top of the camera buttons
  on the right edge (seen in the acceptance screenshots; toasts are transient and dismissible).
- **Phone layout:** the collapsed build strip is for landscape phones only; portrait keeps the full build
  dock (about 28% of a 390x844 screen). The piano's white keys are 44 px wide in the peek sheet on a
  390 px wide phone; narrower phones get slightly narrower keys. The camera framing above a strip or a
  peek sheet was checked by Chromium device emulation only, not on physical phones.
- Server-side movement validation clamps speed to run speed x 1.35 plus a small budget; a
  modified client can still move at that rate, and paths are validated against shared colliders,
  not against a server-side navmesh.
- **Walking off a seat:** walking on just after tapping a chair, before your client knows you sat,
  no longer pulls you back: the client never enters a seat that arrives while you are steering away
  (it asks to stand and ignores that stand's exit teleport), and the server stands you up itself once
  a move is more than 0.15 m from the seat and 1.2 m from where you sat down (then validates the move
  from the exit). Covered by unit and server tests only, no browser check.
- Production builds publish source maps.
- **Interiors:** the browser e2e walks in and out of the Café (`e2e:interiors`, `e2e:combined`) and
  into House 1, the Town Hall and the Workshop (`e2e:activities`) and the Post House
  (`e2e:posthouse`); the General Store, House 2 and the Boathouse are covered by unit tests
  (reachability of every anchor and seat through its door, walls blocking, click-to-move paths),
  screenshots and the door audit (`e2e:doors`), not by a suite. Cycle 03 QA walked into all eight
  once by click-to-move (cutaway open at four rotations, closed outside) with a one-off script. Doors are open
  passages: the door leaf swings open when someone is near, and a "closed" door does not block.
  Outdoor trees are not faded by the cutaway and can hide part of a room at some rotations.
- **Built interiors** open only for the room you stand in: a neighbouring building (built or
  town) between the camera and that room keeps the old outdoor behaviour (tall walls within 2.6 m
  thin out with a dither, others stay), so at some camera rotations a tall neighbour can still
  hide the room. Rooms are found geometrically (any owner's pieces; ≥ 3 sides at least 70% walled
  for a roofless room, at most 12 x 12 m); upstairs, the cutaway shows the storey you stand on
  (`e2e:stairs` check 3); other storeys are covered by unit tests only.
- **Keepers and players do not collide**, and the end of the café counter is open: a player can walk
  round behind the counter and stand next to the barista. On a narrow phone a keeper's tag can be cut
  off at the screen edge.
- **Headless browser tests and timing:** software-rendered Chromium draws 1-3 frames per second, so
  every Playwright action on a page takes about a second; short-lived UI (a speech bubble lives ~5 s,
  the chat preview 6 s) is recorded from before the action that causes it (`e2e:interiors`,
  `e2e:combined`). The suites were green twice in a row on a quiet 4-core machine; with several browser
  suites competing for the CPU they time out, which is why `e2e:all` runs them strictly one at a time.
  A rebuild (`npm run build`) while a suite runs replaces the hashed client bundle under the open pages
  and fails that run (module scripts answered with `index.html`); `e2e:all` refuses to start on a build
  older than the sources but cannot stop a rebuild during the run. The six production-server suites
  take about 1¾-2 hours one after another on a loaded 4-core machine (measured with two other
  workers' browser runs alongside; no quiet-machine number yet).
- **Player building:** built seats work only when you can walk up to them: a chair upstairs or one
  boxed in by furniture has no reachable approach and cannot be sat on. Bushes block placement but
  never movement (as before); cleared rocks stop blocking movement. Upper storeys are walkable only by
  the Stairs piece (stage 2a, see "Stairs"); door steps are a low step, not a staircase.
  Pieces have no hit points, decay or claim areas; the per-player cap, rate limit and admin removal
  are the only limits on how much one person builds. Removing a piece that holds others up is
  refused (remove the top first); admins remove the whole stack. The house roof covers rectangles
  and L shapes only: a T or U house takes intersecting rectangle roofs (cross gable; the valley is an
  overlap, not a mitred valley). L roofs have straight slopes (the rectangle roofs bow 0.1 m) and
  their gable ends overhang by the full eave (0.45 m, the rectangle gable's 0.32 m); an L with a wall
  across between its wings, or already half roofed the old way, keeps the rectangle tool. Roofs
  stored before cycle 05 are unchanged (no migration). The legacy 2 m
  roof tiles still show seams. The browser e2e and the 2,000
  piece measurement ran on one machine with headless software-rendered Chromium; real GPUs, real
  phones and Safari were not tried. Sign text is masked by the same word list as chat (not an
  image/meaning filter) and is reportable.
