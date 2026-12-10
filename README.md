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
| `COLYSEUS_SEAT_RESERVATION_TIME` | `15` | Cycle 10 (Brief MQ), documented only: seconds a matchmake POST holds a seat before its websocket connects. Read by Colyseus itself; leave it at 15. Joining takes two per-address buckets on each POST: `matchmake` (60, one a second: households, the reload wave after a deploy) and the seat-burst guard `matchmakeBurst` (10 at once, then one every 2 s), so one address can hold at most about 17 reservations at a time and cannot fill a room's 50 seats; a refused POST (429 with `Retry-After`) reserves nothing. Since cycle 11 (Brief JR) the burst is taken **first** and `matchmake` only when the burst grants, so a refused join attempt no longer uses up the address's per-minute allowance (the burst grants at most 40 a minute; `matchmake` is a backstop); the 429 text names the wait (`…; try again in N s`, N = `Retry-After`) and the page treats it as "busy": it waits that long, jittered (2-15 s), and keeps trying for up to 90 s before showing the error. |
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
| `WEATHER_FORCE` | (unset) | `clear`, `overcast`, `snow`, `rain`, or with an intensity `snow:0.6` / `rain:0.8`. Holds that weather until unset. `rain` is refused with a warning while `RAIN_ENABLED=0`. |
| `WEATHER_FORCE_COVER` | (unset) | `0`..`1`: hold the snow lying on the ground at this value (screenshots, tests). |
| `SEASON_FORCE` | (unset) | `winter` / `spring` / `summer` / `autumn` instead of the date's season (the weather model uses it too). |
| `SEASON_PHASE_FORCE` | (unset) | One of the six phases (`deep_winter`, `late_winter`, `early_spring`, `spring`, `summer`, `autumn`): hold the land's look (and the season it implies). Beats `SEASON_FORCE` (a contradicting pair logs a warning; the phase wins). |
| `FESTIVE_FORCE` | (unset) | `on` / `off` instead of the winter-lights period (1 Dec – 6 Jan UTC). |
| `WEATHER_SEED` | the world id | Seed of the deterministic weather (tests: a fixed string). |
| `WEATHER_SLOT_MINUTES` | `30` | Real minutes per weather slot (at least 1; tests: `1`). |
| `WEATHER_PHONE_PARTICLES` | on | `0`/`false`: phone and safe clients draw no falling snow **or rain** (the sky, snow cover, wet ground, lights and sound stay). The operator's lever if a phone struggles (cycle 09 R1: `fly secrets set WEATHER_PHONE_PARTICLES=0`, a restart). |
| `RAIN_ENABLED` | on | Cycle 09: `0`/`false`: no rain anywhere (rain fronts stay `overcast`, rain forces are refused with a warning), wetness 0. The operator's off switch. |
| `PERF_READINGS_ENABLED` | on | `0`/`false`: phone readings off — `/api/perf-reading` answers 404, Settings hides "Send this reading", the phone prompt never shows. |
| `GATHERINGS_ENABLED` | on | Gatherings ("What's on"): `0`/`false` = no posting and no list; the panel says gatherings are paused. Stored gatherings stay. |
| `GATHERING_MIN_PROFILE_AGE_MINUTES` | `30` | A profile must be this old (minutes since it was created) to post a gathering. Tests: `0`. |
| `GATHERING_LEAD_MINUTES` | `15` | The earliest start a gathering may have, in minutes from now. Tests: `1`. |
| `GATHERING_DURATION_MINUTES` | `60` | How long a gathering lasts (attendance is counted during it). Tests: `2`. |
| `GARDEN_ENABLED` | on | The Seed House garden: `0`/`false` = no packets, planting or watering (every request is answered `paused`, the panels say the garden is resting); the plots and what grows in them stay. The operator's off switch. |
| `GARDEN_DAY_MS` | `86400000` | Tests only: the garden day's length in ms (minimum `60000`; anything smaller or not a number is ignored with a warning; a warning in production when set). |
| `GARDEN_MIN_PROFILE_AGE_MINUTES` | `30` | A waterer counts towards a flower only when their profile is older than this (they may still water). Tests: `1`. |
| `BUILD_ID` | (unset: read `client/dist/build-id.txt`; `dev` if absent) | Tests only: pretend the served client is this build (1-40 of `A-Z a-z 0-9 . _ -`; anything else is ignored). Shown as `buildId` in `/api/health`. |
| `DISK_WARN_PCT` | `70` | Brief DW: one `[disk]` warning line a day when the volume is fuller than this (1..99); a second, louder line above 85 % (fixed). |
| `PRUNE_TRIVIA_DAYS` | (unset = off) | Brief DW: delete significance-0 World Memory events (trivia) older than this many days, nightly 02:30–04:30 UTC in small batches. Minimum `14`; anything smaller or not a whole number is refused with one boot warning and pruning stays off. Significant events are never deleted. |
| `PRUNE_SESSIONS` | on | Brief DW: delete `sessions` rows that expired or were revoked more than 30 days ago (they can never be used again), nightly. `0`/`false` = keep them. |
| `BACKUP_MAX_MB` | `300` | Brief DW: `GET /api/admin/backup` refuses when the database directory is larger than this (the backup is built in memory). |
| `MEMORY_WARN_PCT` | `80` | Brief MM: one `[memory]` warning line a UTC day when the server's resident memory passes this share of the machine (1..99; anything else: `80` with one boot warning). |
| `MEMORY_LIMIT_MB` | (unset: `/sys/fs/cgroup/memory.max` if a number, else `os.totalmem()`) | Brief MM, tests only: pretend the machine has this much memory (the memory line, the warning and the backup guard's 0.85 × machine). `0` or junk is ignored with one boot warning. |
| `MEMORY_PROFILE` | (unset) | Brief MM, `scripts/memory-profile.mjs` only: `1` logs `[memory] step=… rss=…` once services are up and then every second. Never a route. |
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

**Deploys and open tabs (Brief VR).** `vite build` compiles a build id into the client, a content hash of the
client and shared sources (`client/src`, `client/index.html`, `client/public`, `client/package.json`,
`client/vite.config.ts`, `shared/src`; the first 12 hex characters of a sha256), and writes it to
`client/dist/build-id.txt`; the server reads that file at boot (logged as `[elsewhere] client build: …`) and
reports it as `buildId` in `/api/health`. The same sources always give the same id, so redeploying the same
client, or a server-only change, never bothers anyone. After a deploy, open tabs reconnect as before; after each
fresh rejoin a tab asks `/api/health` once, and if the server now serves another client build a small pill in
the top bar says **"Elsewhere was updated · Reload"** (with ✕, which hides it for that build). It never reloads
by itself and waits while the player is building or typing; on narrow phones the clock and the online count step
aside while it shows. If the deploy changed the protocol version (`CONFIG.protocolVersion`), the server refuses
the old tab's rejoin (`protocol_mismatch`) and the tab shows a calm full-screen card, "Elsewhere was updated.
Reload to keep playing.", with one Reload button, instead of retrying for ever; other refusals on a rejoin
(unauthorized, forbidden, banned) stop at "Connection lost · Rejoin". `index.html` is served with
`Cache-Control: public, max-age=0` (revalidated), so Reload fetches the new page. Tests:
`client/test/updateDecision.test.ts`, `server/test/buildId.test.ts`, `npm run e2e:update`.

## Testing

| Command | What it runs |
|---|---|
| `npm run typecheck` | builds shared type declarations, then `tsc --noEmit` per workspace |
| `npm test` | vitest: `shared/test`, `server/test`, `client/test` |
| `npm run build && npm run e2e:all` | every production-server browser suite below, one after another by default, with one summary: a table of suite, checks passed/total, time, render profile and the frame meter's median p50 per client (ms), the total wall-clock, and `e2e-results/summary.json` (+ each suite's log and result file in `e2e-results/`, gitignored); exit ≠ 0 if anything failed, 2 if the build is older than the sources. `--only build,build2`, `--repeat N` (every run must be green), `--jobs N` (up to N suites at a time, default 1; see [Test render profile](#test-render-profile-and-timings)), `--with-player` (adds `e2e-player`), `--with-ui` (adds `e2e-ui`; needs `E2E_ADMIN_TOKEN` and `E2E_URL`), `--list`, `--affected <base>` (the merge gate: see [The merge gate](#the-merge-gate---affected)). Screenshots that a suite would write to `docs/screenshots/` go to `e2e-results/shots/` instead. Every suite runs with the low-cost test render profile unless `E2E_GFX=full` |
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
| `npm run build && npx tsx --conditions=source scripts/build-scale.mts [--pieces 2000]` | seeds N pieces through the real server path and measures join, bytes, render cost and server timing (numbers under "Player building") |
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
| `npm run build && npm run e2e:springgarden` | flower beds, window boxes and planters through the seasons (Brief SG): own production server (port `SPRINGGARDEN_PORT`, default 2761, fresh temp data dir, `WEATHER_FORCE=clear WEATHER_FORCE_COVER=0 FESTIVE_FORCE=off DAY_LENGTH_MINUTES=12`, `BUILD_RANGE=400`, an `ADMIN_TOKEN` for the phase override), desktop A + Pixel 7 touch B; 5 named checks — A places a flower bed through the build UI and B draws it; a window box is refused on a plain wall and a doorway (ghost and server, `mount_blocked`, "Window box needs a wall with a window") and placed under a window with curtains through the UI (build-layer calls with both new kinds reported, ≤ +4); admin `deep_winter` → `spring` changes the three kinds' (and the window wall's built-in box's) template colour hashes with programs, build calls and frame calls unchanged; a planter and the window wall's built-in box rest in deep winter and are their baked selves in summer; zero console errors. `--scale 2000` instead measures the recolour step in a 2,000-piece world on a Pixel 7 page at tier phone. Logic: `shared/test/seasonalPieces.test.ts`, `client/test/bloomPieces.test.ts`. Screenshots with `SPRINGGARDEN_SHOTS=docs/screenshots/springgarden` |
| `npm run build && npm run e2e:takedown` | taking down the holiday pieces (Brief TD): own production server (port `TAKEDOWN_PORT`, default 2717, fresh temp data dir, weather on, `FESTIVE_FORCE=on WEATHER_FORCE=clear WEATHER_FORCE_COVER=0`, `BUILD_RANGE=400`, an `ADMIN_TOKEN` for the `festive` override), desktop A + Pixel 7 touch B + protocol clients; 5 named checks — after `festive:false` and a reload A's note shows once, ≥ 20 s after the join; Take down → Yes removes A's wreath and tree for A and B within 5 s (one `buildRemoved`), A's string lights stay, `takeDown.last = {removed: 2, skipped: 0}`; B's Remove-tool button reads "(1)" on B only and takes B's tree after the confirm; a protocol client's junk payloads and a burst of 10 remove only its own tree (once) and are rate-limited, nothing of A's or B's changes; B's note and button stay clear of the joystick, action and jump buttons at 390×844, "Keep them" holds after a reload, zero console errors. Logic: `server/test/takeDown.test.ts`, `client/test/takeDown.test.ts`. Screenshots with `TAKEDOWN_SHOTS=docs/screenshots/takedown` |
| `npm run build && npm run e2e:moderate` | moderating from inside the game (Brief MO): own production server (port `MODERATE_PORT`, default 2709, fresh temp data dir); staged first with no moderators (A registers through the REST API, B and C take guest sessions, B places a sign), then restarted with `MODERATOR_PROFILES=<A>,<C>` (C a guest: not active) and a random `ADMIN_TOKEN`; desktop A, Pixel 7 touch B, desktop C, later A again on a Pixel 7; 5 named checks — only A sees the Moderator row and B's forged `mod` actions (protocol client with B's token) are refused `not_moderator` and change nothing (log lines only, nothing in the audit ring); A mutes B 1 h (B's chat refused with the mute text), lifts it from Settings → Moderation, B chats again; A's "Remove (moderator)" on B's sign removes it for both and B gets the owner notice, the admin audit has it; B reports C with chat evidence and A on a phone closes it with a note (stored `closed` + note); A kicks B (kicked screen, rejoin works), bans B 24 h with a reason (rejoin refused), the token is in no bundle file, page response or WebSocket frame, zero console errors. Logic: `server/test/moderators.test.ts`, `client/test/modStore.test.ts`. Screenshots with `MODERATE_SHOTS=<dir>` |
| `npm run build && npm run e2e:disk` | disk watch, tidy-up and the world backup (Brief DW), server only (no browser): own production servers (port `DISK_PORT`, default 2720, fresh temp data dir, a random `ADMIN_TOKEN`, `BUILD_RANGE=400`; a server without `ADMIN_TOKEN` and the restored world on `DISK_RESTORE_PORT`, default 2721); 5 named checks — both admin routes 404 without `ADMIN_TOKEN` (same body as an unknown route) and 401 with no / a wrong token (error body only); a world seeded through protocol clients (pieces, a home, a letter, a gathering) is downloaded as `elsewhere-<date>.tar.gz` (no `ADMIN_TOKEN` / `SESSION_SECRET` inside), a second backup within 10 min → 429; `scripts/restore-backup.mjs` refuses a non-empty target and restores into a fresh dir, and a server on it has the same piece ids, the home, the letter and the gathering; `?prune=dry` counts, `PRUNE_TRIVIA_DAYS=5` → one boot warning, trivia off, nothing pruned; the backup's event-loop stall (server's `monitorEventLoopDelay`) ≤ 1 s and its RSS before / peak / after reported; server logs free of errors. Logic: `server/test/housekeeping.test.ts` |
| `npm run build && npm run e2e:seedhouse` | the Seed House garden (Brief SD), one production server on `SEEDHOUSE_PORT` (default 2723; fresh temp data dir, a random `ADMIN_TOKEN`, `GARDEN_DAY_MS` 20,000 (`SEEDHOUSE_DAY_MS`; the server's minimum since cycle 11, tests only) so a garden day lasts 20 s; 60,000 under the full render profile, i.e. run standalone with its shots going into `docs/` (cycle 11 QA: at 20 s check 1 outlived plot 1's unwatered seed there), every same-day margin built from the run's own measured walk, panel, button, restart and join times and logged as `[seedhouse] timing …`, one page at the beds at a time, `GARDEN_MIN_PROFILE_AGE_MINUTES=1`, spring forced, staged to about noon); 5 named checks — desktop A takes a packet, a second take the same garden day is refused with the panel's text, A plants plot 1 and Pixel 7 B sees the seed within 5 s; B's second water the same day refused, A and B water over the next garden days → it flowers on both pages, a plant only A waters stays a bud; a fresh guest C (a protocol player, under a minute old) waters it: counted as water, not as a waterer (still a bud), one `garden_bloom` without actors and the Gazette's line has a count and no name; a protocol client gets `too_far`, `bad_request` (forged plot, array), `rate_limited` and one auto-mute, no garden frame on any page or client carries a profile id, and a restart on the same data dir keeps plots, stages and A's held packet; Pixel 7 at 390×844 (tier phone) and 844×390 (tier safe): no garden mesh before the first `S2C.garden`, the panel's buttons on top and clear of the controls, programs unchanged and ≤ +4 draw calls with the garden in view, zero console errors. Screenshots in `docs/screenshots/seedhouse/`. Logic: `server/test/garden.test.ts` |
| `npm run build && npm run e2e:memory` | the server's memory and the whole-week Gazette (Brief MM), one production server at a time on `MEMORY_PORT` (default 2726; `ADMIN_TOKEN`, `MEMORY_LIMIT_MB=1024`), the world seeded before it starts with 12,000 events through the persistence API; 5 named checks — the `memory` block and line on `GET /api/admin/disk` (404 without `ADMIN_TOKEN` configured, 401 with no / a wrong token); a compile over the seeded week has `eventsRecorded` 12,000 and cites the event stamped in its last hour; a clean restart keeps `weekPeak`; `MEMORY_LIMIT_MB=400` → `backupFitsNow: false` and the backup 413, 1024 → it is sent; desktop and Pixel 7 open the Gazette panel and see the full count, zero console errors; server logs free of errors. Logic: `server/test/{housekeeping,gazette}.test.ts`. `npm run memory-profile` (same port: never both at once) measures where the memory goes; the table is in docs/DEPLOY.md |
| `npm run build && npm run e2e:arrival` | a warmer arrival on phones (Brief AR): own production server (port `ARRIVAL_PORT`, default 2712, fresh temp data dir, an `ADMIN_TOKEN`, gatherings at test timings), Pixel 7 guests and a registered desktop page; 5 named checks — a new guest's four hint lines exactly and the card's visitors / online numbers equal to the server's (the profiles the test made; the admin players route), then a fresh Pixel 7 page through the real onboarding whose first guest-session request is answered 429 (`Retry-After: 2`, a Playwright route, once) reads the busy line on the entering step within 3 s and gets in (cycle 12, Brief PL); hint and card clear of the joystick, action and jump buttons, camera buttons, toasts, chat preview and nav at 390x844 and 844x390, gone after the first walk; a fresh server says "Quiet today. You might be the first.", the desktop card, and after a gathering is posted the next-gathering line in the viewer's own time zone; a guest's first piece asks for the keep-place note, which shows once after Done, and Make an account opens Settings at Create account, a registered page never sees it; `/api/today` 401 without a session, exactly five keys, rate-limited, zero console errors. Logic: `client/test/arrival.test.ts`, `server/test/today.test.ts`. Screenshots with `ARRIVAL_SHOTS=<dir>`; `ARRIVAL_CLIENT_DIST` (or `CLIENT_DIST`) serves another client build. The suite holds the hint past its 16 s with the debug query `holdControlsHint` (emulated phones are slow here) |
| `npm run build && npm run e2e:update` | "Elsewhere was updated" (Brief VR): own production server (port `UPDATE_PORT`, default 2716, fresh temp data dir unless `UPDATE_DATA_DIR`, a fixed session secret) restarted on the same port and data dir like a deploy, a desktop page and a Pixel 7 page; 5 named checks — restart with `BUILD_ID=other`: both pages want the pill within 20 s of rejoining, Reload gives a first load without it (`serverBuild` `other`); a page in build mode gets it only after Done (within 2 s, timed in the page); restart without `BUILD_ID`: no pill, `serverBuild === clientBuild`, `GET /` revalidates; a rejoin rewritten to `protocolVersion: 999` (`page.route` on matchmake) shows the outdated card and sends no further matchmake request for 30 s; pill and card at 390x844 and 844x390 hit by `elementFromPoint`, the pill clear of the top bar's other items, the joystick and the action/jump buttons, the bar on one line, zero console errors beyond the expected connection lines while the server is away, no page reloads by itself. Build mode ends whenever the page is not connected (`BuildUi`), so the building page enters it again right after its rejoin. Screenshots with `UPDATE_SHOTS=<dir>`; `UPDATE_CLIENT_DIST` (or `CLIENT_DIST`) serves another client build |
| `npm run build && npm run e2e:jumpbutton` | the jump button on phones (Brief JB): own production server (port `JUMPBUTTON_PORT`, default 2715, fresh temp data dir, `BUILD_RANGE=400`, `PLAYER_JUMP` at its default; a second start with `PLAYER_JUMP=0`), Pixel 7 touch B + desktop A (A's token stages an A-frame menu, a bench and a crate, and whispers to B); 6 named checks — at Pixel 7 portrait and landscape and 390x844 / 844x390 the button shows, `elementFromPoint` at its centre is the button, it sits 12 px above the (showing) action button on its column (landscape phone: 12 px left of it, centred on it) and overlaps no joystick, action button, camera button, toast or bottom nav; with a live chat preview (a whisper) the button is still what its centre hits, the preview overlaps none of those or the button, and a tap on the button jumps, the landscape build strip and a peek sheet hide it, the desktop page has none; facing a crate one tap jumps (synced anim `jump`, `jump.jumps` +1) and lands B on its top, on open ground one tap hops forward; no button in build mode, seated, with Settings open, or with `PLAYER_JUMP=0`; Settings → Jump button off hides it, a reload keeps it off, on brings it back; a double-tap on the ground still jumps, zero console errors; with another player 1.3 m away, one finger tap (down, 120 ms, up) on the action button's "Say hi" — placed where the card's Whisper button appears — opens the card and nothing else (chat closed, no whisper target) at 390x844 and 844x390. Logic: `client/test/jumpButton.test.ts`. Screenshots with `JUMPBUTTON_SHOTS=<dir>`; `JUMPBUTTON_CLIENT_DIST` serves another client build |
| `npm run build && npm run e2e:upstairs` | living upstairs: own production server (port `UPSTAIRS_PORT`, default 2698, fresh temp data dir, `BUILD_RANGE=400`, `BUILD_UPSTAIRS` at its default), desktop A + Pixel 7 touch B; a three-storey 6 x 8 m house (flights 0 → 1 and 1 → 2, an open roof floor, a chair on storey 1) is staged with A's own token; 5 named checks — A walks up both flights with the keyboard (server level 2; B draws A at storey 2's height; A's cutaway keeps the floor A stands on), A taps a ground spot from storey 2 and arrives via both flights (server level 0, within 0.6 m), B taps a storey-1 spot from the ground and arrives (server level 1), A sits on the storey-1 chair (B draws A seated within 0.1 m) and stands up on storey 1, zero console errors. Logic: `shared/test/upstairsSeats.test.ts`, `server/test/upstairsSeats.test.ts`, `client/test/levelRoutes.test.ts`. With `BUILD_UPSTAIRS=0` it runs one check: the flights are refused and everyone stays on the ground. Screenshots with `UPSTAIRS_SHOTS=docs/screenshots/stairs` |
| `npm run build && npm run e2e:helpers` | help build my home: own production server (port `HELPERS_PORT`, default 2692); A's flat hut is staged with A's own token on a staging server (`BUILD_RANGE=400`) and made home, then the real server runs 5 named checks — A invites B from the Home panel and B accepts on the invite toast by touch, B places a chair inside and a picture on A's wall and A's card says "Added by B for you", B's roof tile is refused with "Helpers can’t put roofs on…" (ghost, strip, and the server for a forged house roof from B's token), A stops calling it home and removes the wall holding B's picture (both gone on both, B gets the notice), restart keeps the relation and the chair and A (the host) removes it, zero console errors. Logic: `shared/test/helpers.test.ts` (incl. the 500-sequence property test and the 2,000-placement fixture), `server/test/helpers.test.ts`. `HELPERS_CLIENT_DIST` serves another client build |
| `npm run build && npm run e2e:meadow2` | Cove Meadow stage 2 (the entrance): own production server (port `MEADOW2_PORT`, default 2694, fresh temp data dir, `DAY_LENGTH_MINUTES=6` so dusk comes ~3 min in), desktop A (1440x900, mouse) + Pixel 7 touch B; 4 named checks — both clients report the 2 gateposts, 5 lanterns and the same wildflower count in `snapshot().meadow` and the lanterns are dark by day (server clock), A walks the trail by click-to-move from between the gateposts to the meadow's north tip with no server correction while B builds a crate on a flower drift by touch and the flowers under it are hidden on both clients, after dusk the lanterns glow on both, zero console errors. Logic: `shared/test/meadowDecor.test.ts`. `MEADOW2_SHOTS=<dir>` (the review set in `docs/screenshots/meadow/`), `MEADOW2_GRAPHICS`, `MEADOW2_DAY_MINUTES`; `MEADOW2_CLIENT_DIST` serves another client build |
| `npm run build && npm run e2e:helpers2` | helpers stage 2, furnishing a propped house: own production server (port `HELPERS2_PORT`, default 2695); A's 4 x 4 hut on the slope (walls on a stone foundation, four floor tiles, house roof) is staged with A's own token on a staging server and made home, and B is invited and accepts there; then the real server runs 4 named checks — B (Pixel 7, touch) places a bed and a rug on A's floor and A's card says "Added by B for you", A removes the floor tile under the bed (the bed goes on both clients, B gets "… took down a floor that held one of your pieces …"), A uninvites B and removes B's rug (gone on both), zero console errors. Logic: `shared/test/helpers2.test.ts` (incl. the 500-sequence property test and the `directDependents` fixture), `server/test/helpers2.test.ts`. `HELPERS2_CLIENT_DIST` serves another client build |
| `npm run build -w shared && npm run perf:baseline` | rendering baseline for player building (test tooling, counts only): tsx server (`PERF_SERVER_PORT`, default 2672, fresh temp data dir) + Vite dev client (`PERF_VITE_PORT`, default 2673), 2,000 pieces seeded through the real server path, `snapshot().buildRender` (all / visible) and the whole frame in three fixed views (default spawn, `?cam=town_square`, an empty corner); writes `docs/perf/baseline.json` and exits ≠ 0 if visible build triangles or whole-frame calls rise more than 10% over the committed file. `--write` replaces the reference, `--no-compare`, `--views a,b`, `--pieces N`. Each view's line prints where it looked (`camera focus (x, z), player (x, z)`, also in the JSON as `focus` / `local`); every run that measures the default view (not `--views` diagnostics) records "default view looks where the reference looked" — the camera focus within 1 m of the reference's and the player within 0.3 m of the spawn point, else it fails with "a different view: camera at …, player at …, reference …" and the per-mesh `breakdown()` diff (a reference without a focus skips the camera part with a note). In `e2e:all` only as the opt-in `--only perf` |
| `node scripts/smoke-two-clients.mjs [url]` | two browsers join and see each other move |
| `npx tsx --conditions=source scripts/server-integration.mjs [url] --save f.json` then restart the server and `... --verify-restart f.json` | multi-client protocol test (chat, seats, bell, fountain, portal, Gazette, persistence); see the script header for the server env it expects |
| `node scripts/e2e-player.mjs` | movement, camera, click/tap-to-move, collision, remote smoothness, server restart reconnection, touch controls (spawns its own server on `E2E_SERVER_PORT`, default 2604, and a Vite dev client on `E2E_VITE_PORT`, default 5184; `E2E_CLIENT_DIST=client/dist` serves the production build from that server instead of Vite) |
| `E2E_ADMIN_TOKEN=... node scripts/e2e-ui.mjs [url]` | full UI flow incl. panels, settings persistence, mute/block, mailbox, items, register/login, Gazette (~12-15 min) |
| `npx tsx --conditions=source scripts/load-clients.mts --clients 40 --server <url> [--spread-addresses]` | headless protocol clients random-walking (load test tool); since the cycle 08 address limits more than 10 clients need `--spread-addresses` (a per-bot `X-Forwarded-For`) against a test server started with `TRUST_PROXY=1` |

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

Steadier walks and forces (cycle 10, Brief TS). The shared hop helper (`scripts/lib/browser.mjs`
`hopToward`) only taps where the walk ends at least 0.25 m nearer the target than the walker stands
(never its own spot), looking within 3 m of the spot it aims at; when no tap (nor a way round a closed
roof, nor out of a room) makes progress, or four hops in a row end no nearer, it throws `hop gave up at
(x, z), d m from target: every tap within 3 m hit a roof (<roof ids>) or made no progress` instead of
tapping until its timeout. Callers that need an exact spot finish by keys (`e2e:build2` check 12 walks
the last leg onto the cleared rock with `keyboardWalk`); `e2e-ui` reaches the things it uses with the same
roof-aware hop. Phase forces: a suite that sets `SEASON_FORCE` (even to `''`) but not `SEASON_PHASE_FORCE`
gets `SEASON_PHASE_FORCE=''` from `weatherDefaults`, also under `E2E_WEATHER=on`, so an outer
`SEASON_PHASE_FORCE=deep_winter` cannot beat its season; a suite that names neither still follows the outer
forces. Load test: `scripts/load-clients.mts` bots whose room closes (a server restart) stop sending and
join again with a jittered 0.5-3 s backoff, at most 5 attempts, through their own address (waiting, without
spending an attempt, while `/api/health` does not answer); the summary prints `rejoined n/N`, the slowest
rejoin, corrections before and after the first drop and any matchmake 429s seen while rejoining.

Unit tests under load (cycle 13, Brief VT). No global `testTimeout`. The slow shared geometry tests first got
cheaper only by sharing work, every assertion, expected value and sample point as before: meadow AC3's height
profile computes each 0.1 m grid point's `inlandDistance` and `terrainHeight` once (a step's neighbours are bit
for bit the next column's and row's points) and AC2 decides once per cell what all sixteen fills leave out; the
helpers / helpers2 property tests keep the owner's hut verdicts on an empty index per site and options (500
rebuilds of at most 32 huts) and helpers2 reuses the home check while the index is unchanged; `mapLabels`'
MapPanel test loads its modules in a `beforeAll`. Margins AC3, the shared roof-outline L detection, terrain, the
client roof tests, the overlay and the two hooks had nothing to share (the product's `validatePlacement` /
`buildableAt` / roof templates, or a whole world's setup, is the cost). Then, as ruled for cycle 13: every test
or hook of these files at 1.0 s of CPU alone or more has an explicit timeout of 10 x that CPU, rounded up to the
next 5 s, at least 15 s, with the measurement in a comment at the test; existing larger timeouts stay (the client
roof tests' 120 s, the overlay's 60 s, helpers' 120 s, helpers2's 180 s and 60 s). Assertions that measure time
(`shared/test/levels.test.ts`' micro-benchmark, the overlay's reference-loop ratio) are untouched. CPU is process
CPU, one worker, median of three runs (10 December 2026, 1-minute load 7-15 from other work, so absolute times
are high); "before → after" from three interleaved runs of base `a4aa6c2` and the change:

| File | CPU before → after | Tests and hooks ≥ 1.0 s CPU: timeout |
|---|---|---|
| `shared/test/meadow.test.ts` | 6.36 → 5.78 s | AC3 height profile 2.17 → 1.55 s: 20 s; AC1 terrain bit-identical 1.01 s: 15 s (AC2 fills 0.74 → 0.56 s) |
| `shared/test/helpers.test.ts` | 4.17 → 3.57 s | 4. recorded placements 1.63 s: 20 s; 3. property 2.23 → 1.53 s: keeps 120 s |
| `shared/test/helpers2.test.ts` | 17.18 → 10.58 s | 3. property 14.59 → 8.1 s: keeps 180 s; 4. fixture 1.2 s: keeps 60 s |
| `client/test/mapLabels.test.ts` | 1.16 → 1.20 s | none (MapPanel test 0.61 → 0.02 s, its module load 0.59 s now in a `beforeAll`) |
| `shared/test/margins.test.ts` | 2.0 s | AC3 route sweep 1.08 s: 15 s |
| `shared/test/roofOutline.test.ts` | 2.7 s | L detection 1.10 s: 15 s |
| `shared/test/terrain.test.ts` | 1.0 s | none (slowest 0.58 s) |
| `client/test/roofOutline.test.ts` | 3.9 s | L triangles 2.38 s: keeps 120 s |
| `client/test/hipRoof.test.ts` | 4.9 s | triangles 2.45 s, roofRise 2.04 s: keep 120 s |
| `client/test/lRoofLook.test.ts` | 3.8 s | triangles 1.87 s: keeps 120 s |
| `client/test/buildableOverlay.test.ts` | 3.8 s | bulk disc rebuild 1.45 s: keeps 60 s |
| `client/test/townBlooms.test.ts` | 4.3 s | file `beforeAll` (buildWorld) 3.11 s: 35 s |
| `server/test/buildFlood.test.ts` | 8.1 s | file `beforeAll` (shared world) 3.33 s: 35 s; "what never counts" `beforeAll` (two worlds) 4.02 s: 45 s |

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

### The merge gate (`--affected`)

Cycle 11 (Brief ST, ruling R4). `node scripts/e2e-all.mjs --affected <base>` (or `npm run e2e:affected -- <base>`)
runs only the suites a change since `<base>` can reach, plus the smoke set **acceptance, phone, update, seats**,
one at a time (`--jobs 1` unless given; `--jobs 2` only once the combined QA's full-pass measurement recommends it).
Add `--list` to print the gate's decision without running anything. It is for merges only: **a deploy candidate
still needs a full `e2e:all` pass** (no `--affected`).

- Changed paths = `git diff --name-only --no-renames <base>...HEAD` ∪ the working tree's diff against `HEAD` ∪
  untracked files (a rename counts its old path too). Each is read against `scripts/lib/suiteMap.mjs`, a committed
  table of suite → path globs, and the gate prints every path with the suites it reaches, the suites it runs and
  the suites it skips with the reason.
- **Fails closed — every suite runs, with the reason printed:** a missing or unknown `<base>`, any git error (git
  missing, no merge base, a broken index), any changed path that no glob matches, and any path on the
  **always-full list**: `shared/src/{index,protocol,config,collision,levels,jump}.ts`, `shared/src/world/**`,
  `shared/src/building/**`, `client/src/player/**`, `client/src/net/**`, `client/src/world/{World,geom,materials}`,
  `server/src/rooms/**`, `server/src/{index,services}.ts`, `package.json`, `package-lock.json`, any `vite` /
  `vitest` / `tsconfig` config, `scripts/lib/**`, `scripts/e2e-all.mjs`. The map adds its own whole-game list
  (`MORE_FULL`: `client/src/{App,main}.tsx`, `client/src/game/**`, `client/src/state/**`, `server/src/env.ts`,
  `server/src/{auth,interactions,persistence,moderation,activities}/**`, the shared HTTP routes, the package
  manifests, `client/index.html`, `client/public/**`, `shared/src/{clock,math}.ts`).
- **Smoke set only:** docs (`docs/**`, any `*.md`), unit tests (`{client,server,shared}/test/**`, which `npm test`
  runs on every merge) and scripts no suite runs (QA probes, screenshot and perf scripts, `e2e-player` / `e2e-ui` /
  `e2e-doors`).
- **A new suite** is one `SUITES` line in `scripts/e2e-all.mjs` and one `SUITE_MAP` entry (its own script plus the
  sources it exercises). Every `e2e-all` run, with or without `--affected`, first checks that the two lists name
  the same suites and exits 2 if they do not (there is no vitest for `scripts/`).

Example (cycle 11, a change to `client/src/world/Garden.tsx` only): seedhouse plus the smoke set, 5 of 47 suites.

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

**Cycle 08 tree (QL, FT, JB, RS, MO, PR, GA, AR, address limits; QA on `cycle8-qa`).** Thirty-eight suites,
one at a time, from the merged tip 5f2c464. **Run 1, harness defaults, a heavily shared machine** (load average
9-36, median about 15; one earlier attempt was lost to out-of-memory "Target crashed" errors from other
processes): 27 of 38 suites green, 257/278 checks. Seven were test scripts made stale by Brief QL's roof rule
(a tap whose ray meets a closed roof walks to that building's door) or by the MO rework, failing on every run,
and are fixed on `cycle8-qa`: `acceptance` check 6 (a "free" spot over a roof), `camera` 2-4 (the open spot
behind the General Store's roof), `snow` 5 (the grass walk's end drawn over the Workshop's roof), `roofs` 14
(the hop target over House 1's roof, reproduced on an empty world), `gatherings` 6 (expected a non-moderator's
refusal in the audit ring; the MO rework logs it instead), `leftovers` 4 (the default 48-minute day's morning
light changed the torso colour it reads; its server now runs a 480-minute day) and, found in run 2, `readings`
2b (its second centre tap landed on a bench). The rest were load flakes, each green in every later run: `build2`
12 and 14 (2 of 2), `posthouse` (2 of 2), `drag` (2 of 2), `upstairs` 4 (2 of 2), `blank` 10 (2 of 2), `roofs` 5
(4 of 4). **Run 2, `E2E_WEATHER=on WEATHER_FORCE=snow:0.8 WEATHER_FORCE_COVER=0.6 FESTIVE_FORCE=on`, after the
fixes, a quiet machine** (load 2.5-6): 37 of 38 green, 277/278, 2h 38m of suite time; the one failure was
`readings` 2b (6 of 6 runs, fixed; 4 of 4 green since, one of them with the snow settings). `e2e:menu` 5/5 runs
6/6 and `e2e:glaze` 5/5 runs 3/3 in a row (load 2.5-4.6: the FT failures were seen at 9-36, so this does not
re-test them under load). `smoke-two-clients` pass; `e2e-player` 14/14; `e2e-ui` 13/15 once, then 17/17 twice (the
failed run could not reach the post office mailbox and the register step then timed out; not reproduced);
server-integration (save, restart, position save, kill -9) all four phases pass. The 40-client load test with
`--spread-addresses` (new: since the cycle 08 address limits one address gets 10 new guests, so the tool now sends
a per-bot `X-Forwarded-For` to a test server with `TRUST_PROXY=1`; without the flag bot 18 is refused and the
tool says why): 0 corrections in 2 runs with gatherings off (event loop p99 13.3 / 13.5 ms) and 2 with a live
gathering and listed moderators (p99 14.1 / 13.0 ms). `perf:baseline --tier phone` / `--tier safe` (SwiftShader,
measure only): frame p50 424 / 257 ms default view, 740 / 438 town square, 346 / 236 corner, 347 / 223 meadow;
548 / 322 draw calls in the default view (the safe tier draws no shadows). `git diff b9debe0 -- shared/src/world
shared/test/fixtures server/test/fixtures` is empty. `scripts/qa-probes-08.mjs` (abuse probes) and
`scripts/qa-phone-08.mjs` (390x844 / 844x390 prompts, one WebGL context at tiers phone and safe, 12/12): see Not
verified, Cycle 08 (QA notes). Typecheck clean; `npm test` 1,600 passed (3 skipped) in 144 files.

**Cycle 09 tree (VR, TD, DW, TW, RA; QA on `cycle9-qa`).** Forty-three suites, one at a time, from the merged tip
c161de4, on a 4-CPU machine shared with one read-only agent. **Run 1, harness defaults** (load average 1.2-6.2,
median 3.3; 2h 58m): 39 of 43 green, 295/304 checks. `festive-build` 0/5 was stale: the harness's summer pin
(Brief TW R8) hid the snowman it builds; the suite now names `SEASON_FORCE=winter` (5/5 since, every run).
`rain` 5 compared where two 12 m walks stop, which click-to-move scatters by up to 0.06 m (it stops within
0.12 m of its goal, frame-dependent); it now asserts what rain could change (0 corrections, prediction = server,
an identical walkable grid of 513 cells along the route) and reports the end distance: 5 of 5 runs since.
`activities` 9 (A never reaches the anvil: "timed out waiting for stage 1") failed in 2 of 4 runs at load 3.5-4,
and `build2` 12 (B's hop to the cleared rock ends tapping its own spot) in 3 of 4 runs including run 2 and in 2
traced runs (the target is behind House 1's roof from B's camera; the hop helper then has no tap that
makes progress): both written up in the backlog, test-side as far as seen. **Run 2, `E2E_WEATHER=on SEASON_FORCE=spring WEATHER_FORCE=rain:0.8`**,
after the fixes (load 1.3-6.0, median 3.3; 3h 1m): 40 of 43 green, 300/304. `phone` 2-3 ("UI covers" a build
target) passed 2 of 2 reruns with the same settings (load 3.2); `update` 1 timed out waiting for a `load` event
it listened for after pressing Reload (2 runs of 6), now waits for the navigation the script counts (3 of 3
since); `build2` 12 as above. With `E2E_WEATHER=on SEASON_PHASE_FORCE=deep_winter WEATHER_FORCE=snow:0.8
WEATHER_FORCE_COVER=0.6` only a subset ran (see Not verified, Cycle 09 (QA notes)). `e2e:seasons` 5/5 in 8 runs;
its recolour step took 0.1-0.2 ms (budget 6 ms) in 7 and 2 ms in one (load 3.9), the ground pass 0.3-1.7 ms. `smoke-two-clients`
pass; `e2e-player` 14/14; `e2e-ui` 13/15 then 16/16 (the failed run could not reach the post office mailbox, as in
cycle 08); server-integration (save, restart, position save, kill -9) all four phases pass; 40 load clients with
`--spread-addresses`: 0 corrections in 2 runs (18,120 moves each), and with a server restart mid-run the browser
client was back within 5 s (its only console errors the two refused connections); the bots have no rejoin logic.
A deploy rehearsal on the local production build: two pages (desktop, Pixel 7), the client rebuilt with one
changed file (build id 61f26fb4f06c → dcbc4d32b7cb), server restarted on it: the pill on both pages within 2.1 s,
no page navigated by itself; Reload: both on the new bundle, no pill. `perf:baseline` (summer pin, SwiftShader):
within the committed reference in all four views (visible build triangles equal; whole-frame calls 549 / 687 / 158
/ 215 measured, 547 / 687 / 150 / 212 after holding the world's share). `--tier phone` / `--tier safe`: 548 / 322
calls in the default view, the same as cycle 08; programs 48 / 38; `--phase deep_winter` and `--phase spring` add
no program, call or triangle at either tier; `--weather rain:1` adds one program and one call on phone (the rain
layer) and nothing on safe. `git diff 5f2c464 -- shared/src/world shared/test/fixtures server/test/fixtures` is
empty. `scripts/qa-probes-09.mjs` (abuse probes) and `scripts/qa-phone-09.mjs` (prompts, pill and spring rain at
390x844 / 844x390, 15/15): see Not verified, Cycle 09 (QA notes). Typecheck clean; `npm test` 1,772 passed (3 skipped) in 154 files on the QA tip
(246 s), and green in 3 earlier full runs during QA (240-250 s).

**Cycle 10 tree (TS, MQ, MM, SL, SD; QA on `cycle10-qa`).** Forty-eight suites, one at a time, from the merged tip
e9ee50a, on a 4-CPU machine with no other worker. **Run 1, harness defaults** (load average 1.4-7.0, median 3.4;
4h 12m): 44 of 48 green, 329/333 checks. `seasonlook` ran 68 minutes and reported 0/0: `e2e:all` set
`SEASONLOOK_SHOTS`, which makes the suite retake every committed shot instead of checking; the entry no longer names
a shots variable (5/5 in 9m 50s since). `ui` gave up walking to the fountain (the hop wants a walkable tap within
3 m of the basin centre, and the basin is 3 m wide): `goInteract` now clicks the thing as soon as a click would pick it
(17/17 in two runs). `phone` 2-3 failed in both full runs: the roof placement's toast covered the next build target
("UI covers" now names the element); the suite closes the toasts after the roof (3 of 3 since, forced and default).
`leftovers` 4 (the phone character's torso colour between two shots) failed in 2 of 3 plain runs at load 3-4 and
passed in run 2 and in 3 instrumented runs: an open test flake (backlog). Brief TS's targets held: `build2` 12,
`activities` 9 and the e2e-ui mailbox walk green in every run, `acceptance` 17/17 and `gatherings` 6/6 in both runs,
`seasons` 1 recolour 0 ms (budget 6 ms), pass 0.9 ms. **Run 2, `E2E_WEATHER=on SEASON_PHASE_FORCE=deep_winter
WEATHER_FORCE=snow:0.8 WEATHER_FORCE_COVER=0.6`** (load 0.9-7.0, median 3.3; 3h 10m): 45 of 48 green, 337/342.
R12 held: rain, snow, festive-build and build ran on their own season with `SEASON_PHASE_FORCE` cleared, `seasons`
saw `deep_winter (forced)`. `seasons` 4 found no frame with the same characters drawn (a keeper walked into view
between the summer and autumn samples): the check now resamples summer when that happens (2 of 2 since).
`seedhouse` 2-3: B's tap on plot 1 opened the card of A, who stood on it (2 of 2 reruns green; backlog). `phone` as
above. `smoke-two-clients` pass; `e2e-player` 14/14; server-integration all four phases pass (37 checks, then 10
after a real `kill -9` and restart, the café position resumed indoors); 40 load clients with `--spread-addresses`
against a `TRUST_PROXY=1` server, `kill -9` and restart at 45 s of 90: rejoined 40/40, slowest 6.7 s, 0 corrections
before and after (51,576 moves), 0 matchmake 429s (load 0.2-0.3). A deploy rehearsal on the local production build
(`qa-probes-10 --only dr`): a planted seed and a held packet, two pages, a restart onto a rebuilt client (build id
4c574285b606 → 0e3d95242c4b): the pill on both pages after 2.4 s, no page reloaded by itself in 60 s, the garden and
the packet back; Reload brought the new bundle; a changed protocol version showed the outdated card with no reload
loop. `npm run memory-profile`: an existing world 300-358 MB in use, a backup peaking at 461-492 MB; a fresh world
482-564 MB (MM's figures: 300-375 MB, about 500 MB). `perf:baseline` (summer pin): within the committed reference in
all four views (whole-frame calls 549 / 687 / 158 / 216 measured, 547 / 687 / 150 / 212 reference; visible build
triangles equal); at tiers phone / safe 548 / 322 calls and 48 / 38 programs in every one of the six phases, rain
adds one program and one call on phone and nothing on safe. `git diff 5f2c464 -- shared/test/fixtures
server/test/fixtures` is empty. `scripts/qa-probes-10.mjs` (abuse probes), `scripts/qa-phone-10.mjs` (the garden,
prompts and pill at 390x844 / 844x390, 9/9) and the perf two-state investigation: see Not verified, Cycle 10 (QA
notes). Typecheck clean; `npm test` 1,872 passed (3 skipped) in 159 files, twice (289 s and 274 s, load 2.5-5.7).

**Cycle 11 Brief ST (shorter merge checks).** 4-CPU machine shared with three other workers; load is the 1-minute
average sampled every 15 s. `e2e:seedhouse` was 11m 52s (one run, load median 13.8) with 60 s garden days; with
20 s days and measured margins it ran three in a row 5/5 in 7m 02s, 6m 08s and 6m 14s (load medians 8.3, 3.7 and
3.9, minimum 3.3), and 5/5 in 6m 13s with `E2E_WEATHER=on SEASON_PHASE_FORCE=deep_winter WEATHER_FORCE=snow:0.8`
(load median 3.9; the suite keeps its own spring, R12; snow forced). Check 2 (cycle 10: B's tap opened A's card on
plot 1) did not recur in 7 runs (these 4 and 3 earlier trial runs): one page stands at the beds at a time. `leftovers` 4: the
band read on a phone is a ~70 px character seen from above, so a T-shirt or overalls leave the band mostly trousers,
skin and grass (fail shots show the drafted colour worn: no product defect); the check now drafts a dress first and
alternates light / dark colours: 5 in a row 6/6 (load medians 6.2-7.0; the drafts read Δ 47-204 against bars of
9.5-41). Earlier variants: guest's own top 1 failed of 5, T-shirt first 5 of 10, dress alone 3 of 5. Check 5 (House 4
pocket) failed once in those 20 runs ("B did not get into the pocket", load 7): open. `perf:baseline` (load 1-5):
every count equal to the reference in all four views, each view's camera focus printed; `--tier phone` 48 programs /
548 calls in the default view; `--views garden` measured, not compared; the default view moved to the garden
(local edit) fails "a different view … camera 54.19 m off" although its counts pass (the hazard R5 names).

**Cycle 11 tree (JR, ST, PO, TQ, GT, SG; combined QA on `cycle11-qa`).** From the integration tip d1d80d6, on a
4-CPU machine with no other worker; load is the 1-minute average sampled every 15 s. Build and typecheck clean;
`npm test` 1,951 passed (3 skipped) in 167 files (311 s, load 2-5). **Run A, harness defaults, `--jobs 1 --with-player
--with-ui`** (53 suites; 3h 35m; load 1.2-6.5, median 3.3): 51 of 53 green, 374/376 checks. `acceptance` 16/17 (check
6: "no free ground to walk toward rune_2"; alone 17/17 at load 3.2, 17/17 in run B and in the `--affected` run: 1 failure in 4 runs, a flake); `player` 12/13 ("second client
sees smooth movement: too few samples"): `e2e:all` passed `E2E_URL` (meant for e2e-ui) on to e2e-player, which then ran
against the e2e-ui server instead of its own tsx server and Vite client; alone 14/14 (load 1.6); the harness no longer
passes it (`--only seats,player,ui --with-player --with-ui` since: 5/5, 14/14, 17/17 in 11m 50s, load median 1.8). **Run B, `E2E_WEATHER=on SEASON_PHASE_FORCE=deep_winter WEATHER_FORCE=snow:0.8
WEATHER_FORCE_COVER=0.6`, `--jobs 2`** (51 suites; wall 1h 55m, suite time 3h 43m; load 1.0-12.5, median 8.0): 48 of
51 green, 340/346. Red: `homedoor` 6/7 (check 3, "not on screen": the player card sheet in the way), `blank` 10/11
(check 10: the notice at y=305, "not near the top"), `rain` 1/5 ("gate no-snow" on phone B); each green alone at
`--jobs 1` with the same env (7/7, 11/11, 5/5; 18m 34s, load 2-3): `--jobs 2` interactions, not defects (backlog).
**Recommendation (R10): keep the deploy gate at `--jobs 1`**; `--jobs 2` halves the wall time but turns three
suites red at load 8-12. **Other runs:** `smoke-two-clients` pass; server-integration all four phases pass (37 checks,
10 after a restart, then the café position after a real `kill -9`); 40 load clients with `--spread-addresses` against
a `TRUST_PROXY=1` server, `kill -9` and restart at 45 s of 90: rejoined 40/40, slowest 5.3 s, 0 corrections before
and after (52,219 moves), 0 matchmake 429s (load 0.2-2.3). `e2e:update` 3 of 3 at load 4.3-7.8 (and green in runs A
and B). `e2e:leftovers` standalone (full profile, its default) 5 runs: 4 green; run 2 (load 5.4-9.1, alongside a full-profile `seedhouse`) failed check 4 once more ("the character did not change with every look": drafts Δ 8-15 against noise 12; the saved look wore an afro, which may cover the band): still an open flake, rarer than cycle 10 (backlog). **Calendar** (every Node process's clock moved by
a constant-offset `Date` preload; browsers keep the real date; a production server there reports `late_winter:0`
on 2027-02-15 10:00 UTC and `early_spring:0` on 2027-03-01): `townseasons`, `springgarden` and `seedhouse` 5/5 at both
dates (test profile, load 1.5-4.8). Run standalone with its default (its shots go into `docs/`, so the full render
profile), `e2e:seedhouse` failed 3/5 and 2/5 (once on the real date, once on 15 February): check 1 took 104-115 s, past
an unwatered seed's 80 s at 20 s garden days, so plot 1 had withered when B came to water it; the suite now keeps
cycle 10's 60 s day under the full profile (5/5 in 15m 48s, load median 6.5, alongside `leftovers`) and ST's 20 s under the test profile. **Perf** (load 0.4-1.7
unless noted): default `perf:baseline` within the reference in all four views (547 / 687 / 150 / 212 calls), the focus
line PASS in every run; `--tier phone` 48 programs / 548 calls and `--tier safe` 38 / 322 in the default view at all six
phases, rain on phone 49 / 549, safe unchanged in rain; `--views garden` phone 45 / 472 and safe 34 / 218 (within QA's
471 / 218 + 4); with four CPU burners (load 2.8-7.4) phone deep winter 48 / 548 three times and the garden 45 / 472. The
cycle 10 QA figure of 44 / 471 for the garden is not a cycle 11 regression: the cycle 10 tree measures 45 / 472 today
at every merge between it and d1d80d6 (8 commits, identical program sets). Two views not compared with the reference
show a second state: `town_square` at tier phone 54 / 565 instead of 52 / 686 in 2 of 23 runs (both with CPU
contention), the garden 48 / 427 once in 9 (backlog). Town recolour step 1.2-1.5 ms (A) and 1.3 ms on phone, piece
recolour 0.4 ms (`townseasons`, `springgarden`). `git diff 9b85599 -- shared/test/fixtures server/test/fixtures
shared/src/world` is empty; `COLLIDERS` 431 entries, the same hash at 9b85599 and d1d80d6. Probes, phones, the merge
gate and the screenshot review: see Not verified, Cycle 11 (QA notes).

**Cycle 12, Brief FL (acceptance check 6, leftovers 4 / 5).** Diagnosis from cycle 11 QA's failing run (its
`fail-phone-rune_2-noground` shot and logged position): phone B stood just off the Town Hall's west wall with rune_2
31 m north and off screen, and the hall's roof filled the close phone view toward it, so every planned-route and fan
point was on that roof. The search found no free ground because the Town Hall stood in the way from that camera (not
a stale snapshot, a slow page or a product cause). Check 6's search is unchanged; when it finds nothing, `goInteract`
now walks with `hopToward` (`scripts/lib/browser.mjs`, unchanged), searches again if that moved the walker, else turns
the camera one step and searches again; every fallback is logged, shot (`fallback-*.jpg`) and listed in check 6's
detail. Both fallbacks were exercised once each by a forced, uncommitted variant (17/17 both). Runs on port 2774, on
the 4-CPU machine shared with three other builders (load: the 1-minute average at the start / median / max of each
run, sampled every 10 s; a run started only below 8, but other work pushed it up to 9-27 during runs): **base**
(fc937d2's script) 5 runs 17/17, check 6 54.5-69.6 s, median 61.0 s, load median 8.7-18.1; **after** 10 runs 17/17,
no fallback taken in any run, check 6 54.7-75.9 s, median 64.8 s, load median 7.7-16.4 (runs 3m 41s-6m 13s). Three
more interleaved pairs (base, after; load median 9-12): 57.7 / 65.9, 60.5 / 69.4, 50.1 / 57.3 s, no fallback. With
no fallback taken the code that runs is the base's own, so the gap is not the fallback's; check 6's time is mostly
both players' walk to The Unknown and varies by ±10 s from run to run. `e2e:leftovers` 10 runs 6/6 (load median
7.9-18.5, max 9.3-26.6; 5m 19s-8m 56s; check 4 106-207 s, check 5 33-45 s): checks 4 and 5 did not recur, so they
are unchanged (R11).

**Cycle 12, Brief TJ (`homedoor` 3, `blank` 10, `rain` under `--jobs 2`).** Diagnoses (runs alone on port 2777,
load 5-9, plus cycle 11 run B's logs): **`blank` 10** was not a timing race: on a portrait phone the toast stack
sits under the first-visit controls hint (Brief PO), so the notice stands at y = 70, then 174 once the hint shows,
then 267 (2-line "On the island today" card) or 305 (the full suite leaves a 3-line card: hint 226 px), and back at 70
when the hint goes. The old single read passed when it came early and failed at 305 (bottom 371 > 40% of 915) when it
came after the card. Re-specified by ruling: while the hint shows (held, the card answered, two equal reads 300 ms
apart) the notice is 8 px (±2) under the hint, on screen, and no touch control or camera button has the notice at its
centre or at any point where their boxes meet (the zoom-out button's bottom 5 px: 42 x 5 px, 0 points on the notice);
after the hint's close button, near the top (< 40%) as before, with the same point test (the rotate-left button's
box meets the notice's there, 42 x 20 px, every point on the button: a layout nit older than TJ, backlog). The
notice closes itself 20 s after it shows (Hud.tsx, no hold) and its timer starts with the HUD, while the emulated
phone's page is still busy building the world: under load the suite first finds it 14-16 s after it showed (the
page's own clock). So (a) is read on the first page load, the hint closed, and (b), the shot and the Settings tap
come on the next load as soon as the notice shows there (the remembered step-down shows it again; the closed hint
does not come back); every failure carries when the notice and the hint came and went. **`rain`**: run B's red came from check 1 ("frame calls raining
105 vs clear 103"), which threw before its `admin({ reset })`, so the admin `clear` stayed in force and B's gate
read `no-snow` for 176 s (check 2), then checks 3 and 5 followed. Checks 1, 3 and 4 now put the server's weather back
when they fail. Check 1 compares a raining and a clear frame with the same triangle count (the layer is Points: it
adds a call and no triangles), measured: a 1-call, 2-triangle object came into the frame 3 s before the layer went
out and stayed; the old median compare counts such an object as rain. On recorded and forced sequences the new compare
still fails when the rain costs 2 calls (Δ 2) or adds a mesh (no comparable frames). Check 2's 180 s now start at
B's first rain payload, and its gate reasons are listed over time; the 8 s rule is unchanged. Check 5's walk ends
with hops that ask for 0.1 m; click-to-move arrives within 0.12 m of its last waypoint, judged per frame, so under
load it can stop 0.10-0.12 m out, where the hop helper (Brief TS) has no tap left that makes progress: two window
runs lost the reference walk that way. A hop that gives up there now counts only if click-to-move has arrived on a
click whose goal is within 0.1 m of the target (check 5 compares no end point). **`homedoor` 3**: B's
player card sheet (A's) was open over the book's aim point while `useThing` aimed for 180 s (it never closes a
sheet; `hop` returns on arrival without closing one its last tap opened); checks 3 and 4 now close a sheet the suite
did not open, by `snapshot().ui.panel`, and log B's last pointer downs (not reproduced at load 7-11 with
`E2E_DIAG=1`). No `scripts/lib` change. **Measured** in an exclusive window (same client build, 1-minute load
sampled every 15 s; each pair ran with an `e2e:drag` loop as a third partner, since two suites alone held the median
near 4): `homedoor,build2` 5 of 5 green (median load 8.1-10.0), `blank,roofs` 5 of 5 green on the final blank code
(median 7.6-8.8), `rain,activities` with the forced deep-winter env 5 of 5 green on the final rain code (median
7.6-8.0); alone at `--jobs 1`: homedoor 7/7, blank 11/11, rain 5/5 (13:46 and 20:49 UTC, after midday). Three
earlier window runs failed and each led to a change above (blank: the hint gone before it was held; blank: the
notice gone before (b) was read, then before the Settings tap; rain: the reference walk's last hop), so the sets
were run again on the changed code. Margin: the Settings tap came 16.0-17.4 s into the notice's 20 s under load (10.0 s
alone); the rain walk's hops ended 0.08-0.09 m from (26, 0) under load and the new arrival rule was not needed in
those runs.

**Cycle 11 re-check (`69ecb1c`, cycle 11 with SG-2; on `cycle11-recheck`).** Same 4-CPU machine, now shared with
cycle 12 builders; load is the 1-minute average sampled every 15 s, and measured browser runs start under 8. The
container restarted twice during the re-check (see Not verified, Cycle 11 re-check). Typecheck clean (load 7-8.7);
`npm test` 1,957 passed, 1 failed, 3 skipped (load median 16.6): `shared/test/meadow.test.ts` AC3 hit vitest's 5 s
timeout, 15/15 alone (load 16), so 1,958 pass. **Probes** against a 9b85599 checkout (`QA_OLD_CLIENT_DIST`):
`qa-probes-11 --only st` 2 PASS + 1 NOTE (an open cycle 10 page gets the Reload card 2 s after the new server
starts, no TypeError or page error, 0 matchmake requests after it; Reload runs build 20e94a954c5f and draws the
flower bed and the window box; load 7.8-9.2); `--only cd` 2/2 (82 pieces of 56 kinds written by 9b85599 load with
identical rows, the seed too; a bed, a box and a seed survive a restart; load 7.9-9.1). **The unknown-kind guard**,
with a server whose catalog had a 65th kind (`moon_lamp`, a light) and the re-check's client: a live place, an
update and a removal of that kind never reach the index (`unknownKinds` 0→1→2, piece count unchanged), lamp halos
keep refreshing (1→2, and 2→1 when a known lamp is removed), a reload skips the snapshot row, no error line: 5/5
(load 8.1-11.1). **Fixtures:** the `helpers.test.ts` / `helpers2.test.ts` changes only add the label on window-only
`mount_blocked` rows (no verdict changed, no fixture edited); `git diff 115a3a5 69ecb1c -- shared/test/fixtures
server/test/fixtures shared/src/world` is empty; `COLLIDERS` 431 entries, hash unchanged. **Phones:** `qa-phone-11`
12 checks, 0 FAIL (load median 15.2): the window wall's own box and a window box under it both rest in deep winter;
the refusal reads "Window box needs a wall with a window" from the ghost, the status strip and the server.
**Perf:** at load 0.8-3 the default `perf:baseline` passes in all four views (default measured 549 calls); `--tier
phone` 48 / 548 and `--tier safe` 38 / 322 in the default view (load 1.5-8). At load 16-18 the default view drops
to 49 / 370 (phone), 40 / 213 (safe) and 371 calls (high), the same build calls; the d1d80d6 tree on
`cycle11-qa` measures the same 49 / 370 in two A/B runs alternating with this tree (load 7-14), so it is the
load-linked two-state of the backlog, not SG-2. The default compare still PASSes in the reduced state (it copies
the reference's non-build calls), so the compare cannot see it (backlog). **Screenshots:** SG-2's retaken
`pieces-deep-winter-noon-*` shots show a resting town; the `planter-beside-town-window-boxes-deep-winter-noon-*`
shots still had the summer town boxes and are retaken here. **Full pass:** `node scripts/e2e-all.mjs --jobs 1 --with-ui --with-player`, build 20e94a954c5f, completed
in segments after two container restarts (one suite per `--only` call, ruling of the re-check): segment 1, the
first 5 suites (acceptance to build2; 08:18-08:43, load 3.6-6.7); segment 2, the other 48 (roofs to ui;
09:00-12:46, load 1.1-11.4, median 3.2). 51 of 53 green, 374/377 checks. Red: `blank` 10/11 and `rain` 3/5, each
red again alone at load 1-3 (twice) and red in the same way on the cycle 11 QA tree (d1d80d6, `cycle11-qa`) run
the same afternoon, so neither is SG-2. `blank` check 10: the stepped-down notice sits at y=305 (limit 40 % of 915
px) because the first-visit hint and the "On the island today" card stand above the toast stack (with check 10
alone the card is not up yet and the notice sits at y=174, PASS); the same y=305 as in cycle 11 QA run B. `rain`
check 1: the whole frame drops 105-106 → 103 calls when the weather clears (the check allows the layer's 1);
checks 2 and 3 then run without rain because check 1 stops before it sets rain again. `rain` was 5/5 on the
same build at 05:55 UTC in the first, cut-off pass and red from 11:30 UTC on both trees: the whole-frame count
moves with what is in view (the test's note: the walking keepers), so it depends on the hour. Both are test-side
(backlog); neither is loosened here. The cut-off pass before the first restart had also shown `upstairs` 3/5
("no tap point for level 1", load 7) and `blank` 10; `upstairs` was 5/5 in segment 2 (load 2.9-3.3).

**Cycle 12 combined QA (`e9d6ba0`, on `cycle12-qa`).** Same 4-CPU machine, nothing else running; load is the
1-minute average sampled every 15 s, and every measured browser run started under 8. Client build ef4ccac24cc5.
**Run A, the deploy gate** (`node scripts/e2e-all.mjs --jobs 1 --with-player --with-ui`, one suite per `--only`
call): **55 of 55 green, 387/387 checks**, 02:22-06:01 UTC (load 1.2-8.1, median 3.3; `homes` and `posthouse` touched
7.5-8.1 while QA probes ran beside them, after which nothing ran alongside). No suite was red, so none was re-run.
Zero "build refusals reached a strike" lines in any server log of the pass (`drag`, `roomdrag`, `helpers2`
included). **Run B** (`E2E_WEATHER=on SEASON_PHASE_FORCE=deep_winter WEATHER_FORCE=snow:0.8 WEATHER_FORCE_COVER=0.6
node scripts/e2e-all.mjs --jobs 2`; wall 116m 54s, suite time 231m 29s, load 1.3-12.2, median 8.1): 50 of 53 green,
352/356; TJ's three hold (`homedoor` 7/7, `blank` 11/11, `rain` 5/5); zero strike lines. Red: `acceptance` 16/17
(check 6, the portal), `leftovers` 5/6 (check 4) and `gardenmap` 2/4 (check 3, then 4). Each alone twice at
`--jobs 1` with the same env (07:58-08:22, load 2.3-4.0): acceptance 17/17 twice, leftovers 6/6 twice, gardenmap
4/4 then 2/4 again. **`gardenmap` 3 was a test defect, fixed here:** A and B both stand at plot 1 after check 2, a
hop tap on B's way to the seed box landed on A and opened A's player card, and `useThing` never closes a sheet, so it
aimed under the card for 90 s ("not on screen … within player-card"; the class of TJ's `homedoor` 3); check 4 then
found no map. `openStation` now logs a sheet the suite did not open, closes it and tries again (at most three tries);
7 of 7 green alone since (5 with run B's env, 2 default; load 1.6-3.3), the stray card closed in 3 of them.
**Recommendation (R7): keep the deploy gate at `--jobs 1`.** **Acceptance check 6 (FL re-check):** port 2774,
alternating, 09:27-10:20 UTC (load 2.4-3.2): base (the pre-FL script) 4 of 5 green, check 6 49.2 / 52.1 / 52.2 /
262.4 s (median 52.2 s); after (FL) 1 of 5 green, 60.6 s; no fallback was taken in any run, so the code that ran was
the base's own both ways. In the four failures phone B walked into the Town Hall on its way to The Unknown and stayed
in its north-east corner (or got out too late: rune_2 lit more than the 20 s portal window after rune_1), with the
phone readings prompt across the top of the screen. The cycle 11 tree (`cycle11-recheck`) at the same hour: 5 of 5
green, one with the same failed portal walk, recovered (254 s). A test flake older than cycle 12, not FL's change and
not a product defect (the walk logic has no way out of an interior it did not mean to enter); not fixed here
(backlog, with a fix brief). FL's medians cannot be compared fairly from runs that failed. **Other runs:**
server-integration all four phases pass (the café position after a real `kill -9`); 40 load clients with
`--spread-addresses` against a `TRUST_PROXY=1` server, `kill -9` and restart at 45 s of 90: rejoined 40/40, slowest
6.2 s, 0 corrections (51,951 moves), 0 matchmake 429s; `smoke-two-clients` pass (load 0.1-0.7). **Calendar** (every
Node process's clock moved by the constant-offset preload): `townseasons`, `springgarden`, `seedhouse`, `almanac` and
`gardenmap` green at 2027-02-15 and 2027-03-01 10:00 UTC (25/25 checks each date; load 2.1-4.8; the almanac's
fortnight followed the moved clock). **Perf** (port 2778/2779, `PERF_OUT_DIR` outside the repo, 17 runs, load
0.4-2.1): default `perf:baseline` within the reference in all four views (measured 549 / 687 / 158 / 217, nature
state A in every view); `--tier phone` 48 programs / 548 calls and `--tier safe` 38 / 322 in the default view in all
six phases; rain on phone 49 / 549, safe 38 / 322; `--compare-tiers` at deep winter and summer on both tiers passes
(static share, dynamic, life, markers and whole frame equal to `baseline-tiers.json`: phone 548 / 686 / 472, safe
322 / 400 / 218); `--winter-beds frost` at deep winter: the same programs and calls as the default look on both tiers
(48 / 548, 38 / 322) and its compare passes. One view in nature state B: `town_square` at tier phone in
late_winter, 55 programs / 565 calls (the known PV state, not a cycle 12 change); no static-mesh difference in any
compare. **Fixed things:** `git diff 69ecb1c e9d6ba0 -- shared/test/fixtures server/test/fixtures shared/src/world
server/src/rooms server/src/persistence server/src/moderation fly.toml Dockerfile docs/perf/baseline.json` is empty;
`PIECE_KINDS.slice(0, 64)` unchanged (protocol 2); `COLLIDERS` 431 entries, hash 9b4e873505e72d8f on both trees.
On the QA tip (`1415cfc`, 12:29 UTC): typecheck clean; `npm test` 2,015 passed (3 skipped) in 172 files (5m 13s,
load 0.6-5.2). Probes, phones, the old-client check and the screenshot review: see Not verified, Cycle 12 (QA notes).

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
  sent); WebGL 1 or 2, MSAA on / off, shadow map size; the graphics chip name **only if ticked**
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
  # readings (newest first) + count and median fps / p95 ms / draw calls by device × tier × browser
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
  `server/test/perfReadings.test.ts`, `npm run e2e:readings` (port 2710, five checks).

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
| Double-tap the ground (touch) | jump toward the tapped point (onto a table, crate… there if it is within reach). The first tap still walks at once; a tap on a person, a thing or a seat is never part of a double-tap; not in build mode |
| Jump button (touch) | the small round ↑ button just above where the round action button appears (on a landscape phone just left of it, clear of the camera buttons; the same spot whether or not that button is showing): one tap hops forward the way you face, exactly like Space (onto a crate, table, counter…). Not in build mode, while seated, while a panel or the player menu is open, or when the server has jumping off (`PLAYER_JUMP=0`). While it shows in portrait, the chat preview line sits just above it instead of over it |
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
| Settings → Display → Falling snow and rain | on by default: snowflakes while it snows, rain streaks while it rains; off draws neither (snow on the ground and wet paths stay). Reduce motion halves them and stills the flakes' sway |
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

**Phones (cycle 11, Brief PO):** on a portrait phone the first-visit hint and its card sit in the top band under
the top bar (left of the camera buttons, ending well above the character, whose feet are at the screen's centre, and
above the ground up to 5 m west of the spawn), with the toast stack under them while they show; on any phone they
step aside while a sheet or the chat is open. On a landscape phone the toast stack (the gathering, keep-place and
take-down notes with it) stands on the side the character is not on: the left while it is in the middle, the right
if it is well left of the centre; the chat preview moves to the top right while the stack is on the left. The
place-name banner waits while any prompt wants the prompt slot and shows once it is free. In Edit character the
Cancel / Save bar reserves its height in the scroll area (a heading brought into view stops above it; nothing
scrolls past below it). `npm run e2e:overlays` (port `OVERLAYS_PORT`, 2763) checks all of this in Pixel 7
emulation; before / after shots are in `docs/screenshots/overlays/`.

**Phones, part two (cycle 12, Brief PL):** on a landscape phone the first-visit hint and its card stand in the
top-left corner too, under the brand, ending 64 px left of the screen's centre (the readings prompt's own limit), so
clear of the character, the camera buttons and the joystick; while they show, a toast stack on the left sits under
them, starting right of the joystick, and the chat preview stands at the top right. The readings prompt waits while
the hint shows (one corner at a time) and comes once it is gone. A brand-new visitor whose first request is refused
because many people are arriving from the same network (the guest-session or join limit; the game retries by
itself) reads "Lots of people are arriving from your network — you’ll be in shortly." on onboarding's entering step
instead of "Stepping into the Town Square…", and the usual line otherwise (`enteringText` in `Onboarding.tsx`). The
limit itself is unchanged. `e2e:overlays` checks the landscape card and the prompt's wait, `e2e:arrival` check 1
the busy line through the real onboarding (a routed 429); shots `docs/screenshots/overlays/pl-*`.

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
  [Lights, holiday pieces and snowmen](#lights-holiday-pieces-and-snowmen). Since cycle 11: a **flower bed** and a
  **window box** (Garden, all year) whose flowers, like the planter's, follow the seasons — see
  [Flower beds, window boxes and planters through the seasons](#flower-beds-window-boxes-and-planters-through-the-seasons). All text is sanitized and profanity-masked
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

**Taking them down (cycle 09).** Holiday pieces never come down by themselves. From the end of the period
(7 January), the first time you join on a device — not in your first 20 seconds, not while the first-visit
controls hint shows and not while you build — a quiet note says "Your wreath and holiday tree are still up.
The holidays are over — take them down?" with **Take down** and **Keep them**. Take down asks once more
("Take down 3 holiday pieces? This can't be undone." **Yes** / **Cancel**); Keep them closes the note for
good on that device (it is remembered per profile in the browser, from the moment it shows; unanswered it
goes by itself after a minute). All year, the build mode's **Remove** tool also shows **Take down my
holiday pieces (N)** whenever you own at least one wreath or holiday tree. Either way the server takes only
**your own** wreaths and holiday trees (at most 40 per press, oldest first): a holiday piece a helper put up
in your home is theirs and stays, string lights and lanterns (all-year pieces) stay, and a piece that holds
something up or that someone sits on is left in place ("Took down 2. 1 holds something up or is in use;
remove that first."). One press is one build-rate token and one update to everyone; build bans do not stop
you taking your own pieces down.

**Cost.** Every bulb of every built light is drawn by one instanced layer with the lamps' bulb material
(one draw call, no new shader), created only once a light piece exists; at most 2,048 bulbs on High, 512
on Phone and 256 on Safe, nearest to the camera first. Bulbs in a room's cut-away walls are hidden with
them. The pieces themselves are ordinary build groups (one call per kind and style in view) and cast no
shadows. Measured (`node scripts/perf-festive-build.mjs`, SwiftShader, the brief's staged scene of 20
string lights, 4 wreaths, 4 holiday trees, 3 lanterns and 3 snowmen on a plot of ten walls, same page
before and after; `docs/perf/festive-build-tiers.json`): High +11,600 triangles / +15 calls, Phone +6,284 /
+11, Safe +5,836 / +11; one program more on every tier — the garden lamp's glow, first used by the
lantern (without lanterns: 0).

### Flower beds, window boxes and planters through the seasons

Cycle 11 (Brief SG). Two Garden pieces, appended to the catalog after the snowman (the first 62 kinds keep their
indices; nothing is migrated). The protocol version went to 2 with them (SG-2): a page left open from an older build
is refused on its rejoin after the deploy and shows the "Elsewhere was updated" card with Reload, instead of meeting
kinds it cannot draw; and a page now skips a piece of an unknown kind in live updates as it does in snapshots, so a
later catalog addition cannot break an open tab (`client/src/build/sync.ts`, `client/test/buildSyncUnknownKind.test.ts`):

| Piece | Tab | When | What |
|---|---|---|---|
| Flower bed | Garden | all year | a 1 x 2 m raised bed on the ground (solid: you walk round it, like the planter): oak edging and roses, stone edging and marigolds, or brick edging and lavender. Ground level only |
| Window box | Garden | all year | hangs under a window, outside or inside (0.34-0.70 m up, below the sill and below curtains' band, so a box and curtains share a face); garden green and geraniums, oak and daisies, or harbour blue and marigolds. Only on a window wall: a plain wall or a doorway refuses it ("Window box needs a wall with a window"; curtains likewise say "Curtains need a wall with a window") |

**Planters rest in winter.** The planter, the flower bed, the window box and (SG-2) the window wall's own small
built-in flower box follow the town's own seasonal
flowers (the same palette as the town's beds and window boxes, `client/src/world/bloomLook.ts`): in deep winter
the planter and the window box hold evergreen sprigs with a few red berries and the flower bed is bare mulch;
snowdrops in late winter, crocuses then daffodils in early spring, tulips in spring, their own summer flowers in
summer, asters in autumn. Leaves are a little darker in winter. Colours only, on the client: the season's phase
comes from the server's weather message; nothing is stored and nothing changes on the server. The change is made
once per piece style (not per piece), spread over frames (at most 2 ms of a frame), never in the first frame,
with no new shader program or draw call; palette tiles always show the summer look. `TOWN_BLOOMS = 'summer'` in
`client/src/world/bloomLook.ts` keeps the town and these pieces in their summer flowers all year. Cost: each new
kind is one ordinary build group per style (one draw call in view, plus one in the shadow pass); the bed is at most
600 triangles, the box at most 400. Measured (SwiftShader): with one bed and one box in view the build layer drew
+2 calls on desktop and on a Pixel 7 page, with no program added (`e2e:springgarden` check 2); in a 2,000-piece world
of planters and beds (`e2e:springgarden --scale 2000`, Pixel 7, tier phone: 6 styles, 60 groups) a season step took
2 ms of CPU in all (deep winter), 0.8 ms (spring), 0.7 ms (back to summer); `perf:baseline --phase deep_winter`
counts phone 48 programs / 548 calls and safe 38 / 322 in the default view, as the baseline. Screenshots:
`docs/screenshots/springgarden/`.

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

**Cycle 12, Brief PV: the tier reference.** `docs/perf/baseline-tiers.json` holds, per tier (`phone`, `safe`) and
phase, the programs and whole-frame calls of the views `default`, `town_square` and `garden`, plus each view's full
state for the diff (every mesh by `parent/name`: shown or hidden, its draws in one frame main + shadow, the program it
is drawn with, its bounding sphere and zero-scale instances; the program list). It is keyed by phase: the recorded
summer and deep-winter entries have the same counts (2-3 mesh names differ, e.g. the flower meshes), but an exploratory
summer run before the window had the phone garden at 44 programs instead of 45, so each phase keeps its own entry.

- `node scripts/perf-baseline.mjs --tier phone --phase deep_winter --compare-tiers` (also `--tier safe`, any phase in
  the file) compares the program count and the **static share** exactly, and checks the dynamic share against the
  reference's range (below); a mismatch fails with "a different state" and prints the full mesh diff. `perf:baseline` (default) and `docs/perf/baseline.json` are unchanged by it.
- `--winter-beds frost` (Brief WB's `?winterBeds=frost`, that page's look only) can be added to `--compare-tiers`: the frost look
  must match the default look's entry; `--write-tiers` refuses it.
- `--write-tiers` (same options) keeps every run in `e2e-results/perf-tiers-history-<tier>-<phase>.json` and writes
  the entry only when the last three runs of one clean commit passed and are identical; otherwise it refuses and
  prints the differences.
- Every view first waits until the world reports itself settled (season look on the server's phase with no town
  recolour pending, the tier asked for, then 3 s and 10 frames with no change in programs, season step, town stage,
  pieces or build groups). The town's architecture is built in one synchronous pass, so there is no chunk to wait for.
- The scene is read through three.js's own `__THREE_DEVTOOLS__` announcement (an init script of these runs only): no
  client code was added.

**The second state (cycle 11 QA: Town Square at phone 54 / 565 instead of 52 / 686, the garden 48 / 427 instead of
45 / 472) is a real client state, not a measuring fault**, so it is reported, not fixed (backlog: "Nature's meshes
depend on when the join snapshot arrives"). The mesh diff puts every difference in `nature/`: Nature lays out its
ground cover with `collidesAt` (which sees the build's pieces and the cleared nature) and zero-scales cleared plants
before it computes each cell's culling sphere, so what it draws depends on whether the join snapshot arrived before its
last build. After it (the usual state, the reference's): 199 nature meshes, 71 of them wholly cleared with a sphere of
radius 0 at the origin (still drawn) and 55 with spheres stretched to the origin. Before it: 202 meshes with true
spheres and fewer draws. The settle wait cannot change it (the state is fixed when Nature builds). In the dev client the
perf runs use, `StrictMode` adds a second part: React calls Nature's `useMemo` twice and draws the first result while
the second registered the cleared-plant slots, so in state B no cleared plant is hidden (0 zero-scale instances); a
production build would hide them later (not measured). The mesh diff shows both: the `nature/` meshes' count, draws,
spheres (`r…@…`) and `zero<n>` instances. Exploratory runs at load 3.9-4.8 (another full pass running, no burners):
phone deep winter 548 / 565 (B) / 472; with `--winter-beds frost` 370 (B) / 686 / 427 (B): each page load is its own
draw of the race.

**Static and dynamic shares (cycle 12 PV rework ruling).** Each view's draws are counted per mesh over six
consecutive rendered frames. Three kinds of mesh move legitimately, listed in one place in the script
(`DYNAMIC_MESHES`, each with its reason; nothing goes on it without a diagnosis):

| Class | Meshes | Why they move | Allowance |
|---|---|---|---|
| `characters` | `/character` | the player's body (a new guest gets a new look every run) and the walking shop keepers' bodies, which enter and leave the shadow box (a body's shadow draw 0 ↔ 1 from frame to frame: the old Town Square 685 / 686) | reference range ±1 |
| `life` | `life/…` | the keepers' props and the ambient life move on server-timed routes | reference range |
| `indoor-markers` | `activities-indoor/` | indoor activity markers shown or hidden by server state (57-61 of 64 at zero scale) | reference range |

Everything else is the static share. `--compare-tiers` fails on: a different program count; a different nature state;
a static share that is not the same in all six frames or differs from the reference's; any static mesh whose
signature (shown / hidden, draws per pass over the frames, program, size) differs; a dynamic class outside the range
the reference runs' own frames showed plus its allowance. Culling spheres and the dynamic meshes' own signatures are
printed as "info" lines, never compared. The whole-frame calls (median of six samples) are printed only.

**The reference (b3ab8c9, recorded 7-8 December 23:53-00:50 UTC, load 0.3-0.8, 12 runs, every view in state A; summer
and deep winter give the same shares at both tiers, except the phone Town Square's characters 5 in summer vs 5..6 in
deep winter):** programs; static share; dynamic characters / life / indoor markers; whole frame.

| Tier | default | town_square | garden |
|---|---|---|---|
| phone | 48; 530; 2 / 13 / 3; 548 | 52; 664; 5..6 / 13 / 3; 685-686 | 45; 455; 1 / 13 / 3; 472 |
| safe | 38; 309; 1 / 9 / 3; 322 | 41; 387; 1 / 9 / 3; 400 | 34; 206; 0 / 9 / 3; 218 |

The file is about 1 MB (every static mesh's signature and sphere per view, tier and phase, kept for the diff).

How a run tells the states apart: every view prints `nature state A|B (n meshes, n with zero-scale instances, n wholly
zero)`. The seeding clears every clearable plant, so state A always has zero-scale nature instances (199 meshes, 126 of
them, 71 wholly cleared at phone; 195 at safe) and state B none (202 meshes at phone, 194 at safe). A state B view
fails `--compare-tiers` as "a different state (state B)" with the diff, and `--write-tiers` never records a run with a
state B view. In state B the diff also shows the 907-instance meshes at the root and `build-lamp-halos` with an empty
sphere (`r-1.0`), a second shadow-depth program variant and two to three more programs: the page was built before the
join snapshot (phone 54 / 565 in the Town Square, 49 / 370 default, 47 / 427 garden; safe 44 / 304 Town Square).

**The window's first runs** (exclusive window, 7 December, `--compare-tiers` as it was then: whole-frame calls exact, reference 7f00d4c, since re-recorded; time UTC, 1-min load at start → end):

| # | time | load | burners | run | result |
|---|---|---|---|---|---|
| 14 | 22:19-22:24 | 0.49 → 0.91 | 0 | phone deep winter | match ×3 |
| 15 | 22:24-22:29 | 0.91 → 0.63 | 0 | phone deep winter | match ×3 |
| 16 | 22:29-22:35 | 0.63 → 0.59 | 0 | phone deep winter | town_square 685 (±1, state A), others match |
| 17 | 22:35-22:40 | 0.59 → 0.84 | 0 | phone deep winter | town_square state B 54 / 565, others match |
| 18 | 22:40-22:46 | 0.84 → 0.80 | 0 | phone deep winter | match ×3 |
| 19 | 22:46-22:50 | 0.80 → 0.61 | 0 | safe deep winter | town_square state B 44 / 304, others match |
| 20 | 22:50-22:55 | 0.61 → 0.65 | 0 | phone deep winter `--winter-beds frost` | match ×3 (frost = default look) |
| 21 | 22:55-23:00 | 0.65 → 0.47 | 0 | safe deep winter `--winter-beds frost` | match ×3 (frost = default look) |
| 22 | 23:00-23:05 | 0.75 → 4.60 | 4 | phone deep winter | default B 49 / 370, garden B 47 / 427, town_square 685 (±1) |
| 23 | 23:06-23:11 | 4.55 → 4.82 | 4 | phone deep winter | default B, garden B, town_square match |
| 24 | 23:11-23:17 | 4.75 → 4.79 | 4 | phone deep winter | garden B, others match |
| 25 | 23:17-23:23 | 4.72 → 4.74 | 4 | phone deep winter | default B, others match |
| 26 | 23:23-23:29 | 4.68 → 4.78 | 4 | phone deep winter | town_square 685 (±1, state A), others match |
| 27 | 23:29-23:34 | 4.78 → 0.81 | 0 | phone summer | match ×3 |
| 28 | 23:34-23:38 | 0.81 → 0.82 | 0 | safe summer | match ×3 |
| 29 | 23:39-23:43 | 0.64 → 0.71 | 0 | safe deep winter | match ×3 |

The ten phone deep-winter runs (14-18 quiet, 22-26 with four `yes > /dev/null`): every run either matched in all
three views or failed with "a different state" and the full mesh diff. State B: 1 view of 15 quiet, 6 of 15 with
burners (it is a race against the join, so CPU contention makes it likelier). The three ±1 failures (16, 22, 26) were in state A and
came from the whole-frame comparison these runs still used: their diffs named only the three classes now in
`DYNAMIC_MESHES` (a keeper body's shadow draw, the keepers' props, the indoor markers); the rework compares the static
share instead (runs below).

**The rework's runs** (8 December, reference and code b3ab8c9, no burners; time UTC, 1-min load at start → end).
Recording: runs 30-41, three per tier and phase, 23:52-00:50, load 0.27-0.82, every view state A, the three runs of
each identical on the static share. Comparing:

| # | time | load | run | result |
|---|---|---|---|---|
| 42 | 00:51-00:56 | 0.36 → 0.77 | phone deep winter | match ×3 (548 / 686 / 472) |
| 43 | 00:56-01:01 | 0.77 → 0.97 | phone deep winter | match ×3 (Town Square 685-686) |
| 44 | 01:01-01:07 | 0.97 → 0.62 | phone deep winter | match ×3 (Town Square 685-686) |
| 45 | 01:07-01:12 | 0.62 → 0.67 | phone deep winter | match ×3 (Town Square 685-686) |
| 46 | 01:12-01:17 | 0.67 → 0.79 | phone deep winter | match ×3 |
| 47 | 01:17-01:23 | 0.79 → 0.72 | phone deep winter | match ×3 (Town Square 685-686) |
| 48 | 01:23-01:28 | 0.72 → 0.75 | phone deep winter | default state B (50 programs / 370): fails as "a different state (state B)"; excluded; others match |
| 49 | 01:28-01:33 | 0.75 → 0.70 | phone deep winter | match ×3 |
| 50 | 01:33-01:39 | 0.70 → 0.73 | phone deep winter | match ×3 (Town Square 685-686) |
| 51 | 01:39-01:44 | 0.73 → 0.72 | phone deep winter | match ×3 (Town Square 685-686) |
| 52 | 01:44-01:49 | 0.72 → 0.67 | phone deep winter | match ×3 (Town Square 685-686) |
| 53 | 01:49-01:54 | 0.67 → 0.50 | safe deep winter | match ×3 (322 / 400 / 218) |
| 54 | 01:54-01:59 | 0.50 → 0.66 | phone summer | match ×3 |
| 55 | 01:59-02:04 | 0.66 → 0.75 | negative: phone deep winter against a copy of the file with the Town Square's `world/terrain` set to 2 main draws (static share 665) | fails: "a different state: static share 664 (reference 665); 1 static mesh name(s) differ (world/terrain)", diff `mesh world/terrain: was [shown 2+0 …] → now [shown 1+0 …]`; default and garden match |

Ten quiet phone deep-winter runs in state A (42-47, 49-52) match in every view, the Town Square's whole frame
moving between 685 and 686 inside the `characters` allowance; one run (48) had a state B view, which failed as a
different state and is not counted.

**The default reference and state B (cycle 11 re-check: `town_square` 566 against 687).** The default `perf:baseline`
(auto tier: high on desktop) measured 549 / 686 / 158 / 217 here (run 1, 21:13, load 0.6, every view state A; all four
views within the reference, build counts identical) and 371 / 566 / 150 / 229 in the morning run (load 5.4). 566 is
the Town Square in state B at tier high; 687 is the reference's state A. The default compare holds the world's share at
the reference and measures only the build's share, so it passes either state; each view now prints its nature state.
`docs/perf/baseline.json` is unchanged (backlog row).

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

### The Seed House garden

Cycle 10, Brief SD (stage 1). Six shared plots and a seed box stand just outside House 4's front fence, left of
its garden path. Everything that grows there was planted and watered by real players: nothing is seeded, empty
plots are honest, and keepers never water.

- **Take a packet.** At the seed box, **Take a packet**: one packet per profile per garden day, of a flower that
  suits the season (snowdrops or crocuses in winter, daffodils or crocuses in early spring, tulips or daffodils in
  spring, sunflowers in summer, asters in autumn; the kind follows the weather's season, admin forces included). An unplanted packet keeps
  until the end of the next day.
- **Plant it** in any empty plot (**Plant here**). One plant per profile at a time, one plant per plot.
- **Water** any planted plot once a day (yours or anyone's). Each garden day on which a plant was watered moves
  it one stage when the day ends: seed, sprout, bud. A bud opens only once **at least two different people**
  have watered it (profiles younger than 30 minutes may water, and the day counts, but they are not counted as
  one of the two). A plant left three whole days without water withers and the plot is free again; a flower goes
  to seed five days after it opened.
- **Garden day.** One real day by the server's clock (UTC), the same for everyone.
- **Privacy.** Nobody sees who planted or who watered a plant, how many people watered it or when: a plot shows
  its flower and its stage, and "yours" / "you watered it today" only to you. The first flower of each kind in
  each season puts one line in the Gazette ("The first tulips of spring opened in the Seed House garden, watered
  by 3 residents."): a count, never a name.
- **Rules (server).** `C2S.gardenTake` / `gardenPlant` / `gardenWater`, each answered with `S2C.gardenResult`
  and then your own `S2C.garden`. Checked on the server: your position (on the ground, within reach of the box
  or plot), not banned or build-banned, the per-profile `garden` rate limit (6, then one per 10 s; a refusal
  counts towards the automatic chat mute like every other limit). `GARDEN_ENABLED=0` pauses it.
- **Built pieces.** A plot with a live built piece within 1 m when the server starts is left out of service (a
  covered seed box pauses the garden); move the piece and restart to bring it back.
- **Storage** (no migration): world kv `garden:plot:<plot>`, `garden:held`, `garden:first_blooms`; world set
  `garden:packet:<day>`.
- **World data.** The seven stations are new interactables, so `worldDataHash` changes (by design). Colliders,
  fences, nature, clearable nature and the click-to-move grid are unchanged (pinned by
  `shared/test/gardenStations.test.ts`).
- **Reading it (cycle 11, Brief GT).** A planted seed is a soil mound with a short marker peg in the packet's
  colour; sprouts are drawn 1.6× and buds 1.15× their cycle 10 size, flowers as before. The crocus and snowdrop
  sprouts (the winter packets, the smallest) are floored so they read like the others: 1.86× and 1.74× their
  cycle 10 size, over the 1.6× the rest keep — an approved exception, the only way a winter sprout reaches 14 px
  on a phone. On the `phone` graphics tier every plant is ×1.25 again (the same meshes and program, a matrix
  change). Measured by `e2e:gardenlook` on a Pixel 7 (412×839, default zoom; the tallest plant of a plot through
  the page's own projection): seed 10.3 px, crocus / snowdrop sprout 14.5 px, snowdrop bud 25.4 px, against 1.3,
  6.3-6.7 and 17.7 px for the cycle 10 shapes at the same scale; programs unchanged and +3 or +4 draw calls with
  the garden in view. Each bed (now 0.68 m square) and its plants are drawn 0.5 m behind its plot's station, away
  from House 4: a tap on plot 1 or 2 stops you about 0.5-0.7 m in front of the bed (within reach); the stations,
  their reach and the server's checks are unchanged. A tap on a back-row plot (4-6) from the front stops you on
  the edge of the front-row bed before it (0.07 m off to 0.02 m on), where your figure covers that bed's plant on
  screen at the default camera turn. House 4's roof covers 5 of the 6 beds at one camera turn of four (the same
  as before the move), House 5's roof all six at another.
- **The bed map (cycle 12, Brief GB).** The seed box sheet (above **Take a packet**) and every plot sheet (under
  the plot's own words) show the six beds as a small 2 × 3 map, laid out as the beds lie on screen at the default
  camera turn: the front row (by the seed box) on top, plots 3 · 2 · 1, the back row 6 · 5 · 4 below; the caption
  says "From the path". Each cell gives the plot's number and its words ("An empty plot", "Tulips, sprouting", …;
  "Resting" for a plot out of service), and, only in your own copy of the garden, "yours" and "watered today". In a
  plot sheet that plot's cell is outlined. A tap on a cell does exactly what a tap on that plot in the world does:
  you walk up if you are out of reach (or "Can't find a way there"), then the interact the server answers by
  opening the plot's sheet; nothing else is sent and the server checks reach as always. It answers the back-row
  problem above: standing at a back-row plot, the open sheet still says what the front-row plant hidden behind
  your figure is doing. On a phone's peek sheet the spacing is tighter so the map and the action button both show
  without scrolling (the seed box's standing explanation moves under the button); in landscape the button stands
  beside the plot's words (or the held packet), so nothing in the sheet reaches down over the bottom nav. DOM only
  (`client/src/activities/{bedMap.ts,GardenPanel.tsx,garden.css}`): nothing new in the canvas. Unit tests `client/test/bedMap.test.ts` (the order pinned from the stations' positions, every stage,
  the viewer's own flags only, resting plots, nothing sent while rendering); `npm run build && npm run
  e2e:gardenmap` (port `GARDENMAP_PORT`, default 2771; four checks: "yours" for the planter only, "watered today"
  for the waterer only, a cell tap out of reach walks and opens the plot within the server's reach, map and
  button uncovered and above the fold at 390×844 and 844×390; screenshots in `docs/screenshots/gardenmap/`).
- **Tests.** `shared/test/gardenStations.test.ts`, `server/test/garden.test.ts`, `server/test/gazette.test.ts`
  (the bloom line), `client/test/garden.test.ts`, `client/test/gardenLook.test.ts` (sizes, bed clearances, where a
  tap-walk ends); `npm run build && npm run e2e:gardenlook` (port `GARDENLOOK_PORT`, default 2762; a 20 s garden
  day, late winter forced; screenshots in `docs/screenshots/gardenlook/`).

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
- **Rain** (cycle 09): spring, summer and autumn fronts may bring rain (30 %, 8 %, 20 %), mostly as
  showers; winter is exactly as before. See [Rain](#rain). `RAIN_ENABLED=0` switches it off.

**The land through the year** (cycle 09). After the lights come down the island changes with the real
calendar, the same for everyone. The server sends the land's phase with the weather (UTC, northern
hemisphere): **deep winter** (1 Dec – 14 Feb: no wildflowers, straw-tinted grass and tufts, oaks, birches and
fruit trees dull and brownish, pines unchanged), **late winter** (15 Feb – end Feb: a few white snowdrop
clumps), **early spring** (March: yellow and purple clumps, the grass greening week by week, a light fresh
green on the trees), **spring** (April – May: the wildflowers back, fruit trees in pink and white blossom in
April, then leaf green), **summer** (June – August: exactly as before) and **autumn** (September – November:
oaks rust and gold, birches yellow, fruit trees orange, by the week; fewer flowers, purple asters). It is all
done by recolouring existing models' vertex colours on the CPU, drawing fewer of the existing flowers and
tinting the ground: no new instances, shader programs, draw calls or triangles, the same on every graphics
tier, and nothing changes before the first weather message. Walking, building and collision never read it.
`SEASON_PHASE_FORCE` (or the admin `phase`) holds a phase (at its middle); `SEASON_FORCE` alone stands for
that season's middle phase (`winter` → deep winter); `WEATHER_ENABLED=0` does not change the phase. Browser
suites and `perf:baseline` run with `SEASON_PHASE_FORCE=summer` (`perf:baseline -- --phase <name>` measures
another phase); `npm run e2e:seasons` (port `SEASONS_PORT`, 2718) checks the looks.

**Seasons you can read** (cycle 10, Brief SL; `client/src/world/seasonLook.ts`). A January noon without snow now
looks cold: the grass a pale frosted grey-green (never straw), oaks, birches and fruit trees a bare-looking cool
grey-brown, pines and bushes still green, and the daylight a little lower and cooler with bluer sky light
(`seasonLight`: sun × 0.85 in deep and late winter, fading out across early spring). From 15 February the
snowdrops cover half the wildflower spots (was a quarter) with petals 1.8 × their size, so the clumps show on a
phone; every other phase draws the petals at their baked size and position exactly. March greens the grass and
the oak, birch and fruit canopies week by week to a fresh yellow-green, held through the first half of spring (to
about 9 May) and back to summer green from about 16 May (the fruit trees still blossom in April). Summer and
autumn are exactly as before. Still CPU only: vertex colours, the flower templates' petal positions (one upload
per change) and multipliers on the existing lights; no new instance, light, shader program or draw call on any
tier. **One switch:** `WINTER_LOOK` in `client/src/world/seasonLook.ts` (`'cool'`, the default). Setting it to
`'warm'` and redeploying restores the cycle 09 look exactly (straw winter, snowdrops at a quarter and summer size,
the cycle 09 spring, no seasonal light; unit-tested against recorded cycle 09 outputs). The Town Square's flower
cart and window boxes are part of the town's merged building geometry and do not change with the seasons (planters
are cycle 11's); the square changes through the light, the lawns around it and the rain.
`npm run e2e:seasonlook` (port `SEASONLOOK_PORT`, 2722; noon screenshots with `SEASONLOOK_SHOTS`) checks the looks.

**The town through the seasons** (cycle 11, Brief TQ; `client/src/world/bloomLook.ts`). The town's own flowers
now follow the phase too (this supersedes the note above that the cart and window boxes never change): in deep
winter the Town Square's flower beds are bare mulch, and the flower cart, the cottages' and shops' window boxes and
the flowering shrubs hold evergreen sprigs with a few red berries; snowdrops in late winter; crocus in the first
half of March, then daffodils; tulips in April and May; today's flowers in summer; asters in autumn. Leaves in the
boxes and beds are a little darker in winter. Colours only: the same merged geometry (positions and every untagged
vertex colour pinned against the cycle 10 build in `client/test/townBlooms.test.ts`), recoloured on the CPU from a
kept copy of just the tagged flower and leaf vertices and uploaded range by range, inside the season look's
per-frame budget and never before the first weather message; no new mesh, program or draw call on any tier.
Indoor pots keep blooming all year. **One switch:** `TOWN_BLOOMS` in `client/src/world/bloomLook.ts`
(`'seasonal'`, the default); `'summer'` and a redeploy give today's town bit for bit (nothing is registered).
`snapshot().seasonLook.town` reports the stage, the chunks and ranges registered, colour and position hashes per
chunk and the last step's time (`lastMs`). `npm run e2e:townseasons` (port `TOWNSEASONS_PORT`, 2760; noon
screenshots with `TOWNSEASONS_SHOTS=docs/screenshots/townseasons`) checks it; it moves its server's clock to
March and later April with a Node preload, because the admin phase always forces progress 0.5.

**Winter beds: a frost look to compare** (cycle 12, Brief WB; `client/src/world/bloomLook.ts`). A second deep-winter
look exists beside today's: the Town Square's beds a frosted pale straw (`#cfc29c`) instead of brown mulch, the
flower cart, window boxes and shrubs a darker holly green (`#2c4a33`, `#34573b`, `#27432e`) with only a few berries
(6 %, a deep red `#8c1c26`, instead of 30 % `#b3262e`), and the leaves a cooler shade (multiplier 0.64 / 0.74 / 0.80
instead of 0.68 / 0.76 / 0.74). It changes only the deep-winter (`bare`) palette: every other phase, and the default
look, are bit for bit as before. **Today's look stays the default:** `WINTER_BEDS = 'mulch'` in `bloomLook.ts`.
**The query:** add `?winterBeds=frost` to the address (for example `https://<your host>/?winterBeds=frost`) to see
the frost look on that page only; `?winterBeds=mulch` or no query gives today's look. It is read once when the page
loads (`client/src/world/seasonLook.ts`, `PAGE_WINTER_BEDS`), and the town and the garden pieces (planters, flower
beds, window boxes, the window wall's own box) both use it, so they always agree; nothing is stored or sent, and it
works on production. Colours only, through the same recolour: no new program, draw call or light on any tier, and
nothing in the first frame. To adopt the frost look for everyone: `WINTER_BEDS = 'frost'` (one line, a deploy). To
take the query away: make `winterBedsFrom` return `null`. Only the tagged flower heads and leaves change: the beds'
soil is part of the bed's own geometry and stays brown, so frosted beds read as pale straw stems on dark soil.
Comparison shots: `docs/screenshots/townseasons/frost-*` (the Town Square at noon with no snow and with cover 0.6, and a
cottage window box, desktop and Pixel 7; `frost-side-by-side-*` puts each beside today's look from the same spot and
time). They were taken with `e2e:townseasons`' shot mode (`TOWNSEASONS_SHOT_PREFIX=frost
TOWNSEASONS_LOOKS=deep-winter,deep-winter-snow`, `TOWNSEASONS_CLIENT_DIST` a build with `WINTER_BEDS = 'frost'`,
which draws exactly what the query draws) and the same command on today's build for the left halves.
`node scripts/qa-phone-11.mjs --only town` opens every page both ways at once and measures each look from the same
spot with the other guest on the same other spot: programs and calls equal (cycle 12 run: phone 37 / 72, safe 35 /
68, phone landscape 37 / 78, desktop 36 / 79, both looks), one WebGL context, the town's colours different.

**Switches.** The env table above (`WEATHER_ENABLED`, `WEATHER_FORCE`, `WEATHER_FORCE_COVER`, `SEASON_PHASE_FORCE`,
`SEASON_FORCE`, `FESTIVE_FORCE`, `WEATHER_SEED`, `WEATHER_SLOT_MINUTES`, `WEATHER_PHONE_PARTICLES`, `RAIN_ENABLED`). A bad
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

Fields: `weather` (`clear` / `overcast` / `snow` / `rain`, optionally `:0..1`; `rain` refused while `RAIN_ENABLED=0`), `cover` (0..1, clamped), `season`,
`festive` (true / false), `phase` (cycle 09: one of the six phases below, or null; implies its season and beats
`season`), e.g. `-d '{"phase":"spring"}'`. Dev client only (never sent anywhere): `?snowCover=0..1` and `?festive=0|1` change
what is drawn, next to the existing `?weather=`; production screenshots use the server switches.

**Tests.** Every browser suite's server runs with `WEATHER_ENABLED=0 FESTIVE_FORCE=off` (`scripts/lib/server.mjs`),
so the suites stay deterministic in December, unless the suite sets either itself or the run has
`E2E_WEATHER=on` (then the harness's own `WEATHER_*` / `FESTIVE_FORCE` reach every server). `perf:baseline` pins
the same, so the committed reference stays comparable; `--festive on`, `--weather snow:1`, `--cover 0.6`
and `--tier high|phone|safe` measure a view under those conditions into `e2e-results/perf-<label>.json`
without comparing. `npm run e2e:weather` (`WEATHER_PORT` 2703) checks delivery, the admin override, a late
joiner, restart equality and `WEATHER_ENABLED=0` with a desktop and a Pixel 7 client.

### The island almanac (cycle 12, Brief AL)

The Gazette has a fourth tab, **Almanac**: the last fourteen UTC days of the island's weather, one cell per day
(14 in a row; two rows of 7 when the panel is under 600 px wide, as on phones), each with its hours of snow and of
rain, the deepest snow cover and how many snowmen went up that day. The first snow of the winter (1 November –
15 March) is named. Counts only: nothing in it names a player.

- **From the model, not stored weather.** `server/src/weather/almanac.ts` samples the deterministic model
  (`weatherAt` / `snowCoverAt` with the weather service's own seed and params) every 15 minutes of each UTC day. A
  quarter hour that touches an operator's force is **"set by the keeper"**: an env-forced boot (`WEATHER_FORCE`,
  `WEATHER_FORCE_COVER`, `SEASON_FORCE` or `SEASON_PHASE_FORCE`; until the next boot) or an admin force of weather,
  cover, season or phase (from the weather override log: until it is cleared, reset, or the server restarts). A
  quarter hour in a boot with `WEATHER_ENABLED=0` is **"weather off"**. Neither is ever counted as snow, rain or
  cover; the cell carries a "keeper" / "off" tag and a line under the row says how many hours. `FESTIVE_FORCE`
  alone is not a weather force.
- **Never before its first boot.** `world_kv` keys (no schema change): `almanac:since` (the first boot with the
  almanac, written once), `almanac:boots` (`{ ts, envForced, weatherOn }`, the last 60 boots), `almanac:snowmen`
  (snowman pieces placed per UTC day, the last 30 days; a melt or a removal never subtracts) and `almanac:days`
  (each finished day as first computed, the last 14; shown as stored afterwards even if the model changes). "The
  almanac starts on …" shows while fewer than 14 days exist. A failed write is logged and never fails anything.
- **Route:** `GET /api/almanac` (session required, the per-address `rest` limit; 401 / 429 as `/api/today`) →
  `{ enabled, since, firstSnow, days }`; `WEATHER_ENABLED=0` → `enabled: false` and no days (the tab says the
  almanac is resting). One computation per process per UTC hour, override-log change, boot and snowman (the server
  logs `[almanac] computed …` for each); the tab asks again when the weather turns forced or back, when a snowman
  goes up in view, and every 5 minutes while open. DOM only: nothing is drawn in the 3D view.
- Logic: `server/test/almanac.test.ts`, `client/test/almanacView.test.ts`; browser: `npm run e2e:almanac`.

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

### Rain

(Cycle 09, Brief RA: the server decides when it rains and how wet the ground is; every client only draws it.)

- **When:** from 1 March about a third of the weather fronts bring rain (spring 30 %, summer 8 %, autumn
  20 %), mostly as **showers**: a rain front always starts with rain, and each of its later 30-minute slots
  has a 35 % chance (`CONFIG.weather.showerDryChance`) of being a dry, overcast gap. Winter is exactly as
  before (its table has no rain). `RAIN_ENABLED=0` switches rain off everywhere (fronts stay overcast, the
  ground stays dry, `WEATHER_FORCE=rain` and the admin `rain` are refused).
- **Falling rain:** thin grey-blue streaks fall around wherever you are looking, in the same layer as the
  snow (one `Points` draw call, the same shader program, the same caps and rules: 2,400 streaks on High, 600 on
  Phone, none on Safe; on a phone not before 8 s after the first frame). Switching between snow and rain changes
  uniforms only and never compiles anything. Settings → Display → **Falling snow and rain** turns both off;
  `WEATHER_PHONE_PARTICLES=0` takes both off phones (they keep the sky, the wet ground and the sound).
- **Sky:** rain dims like overcast, with a cooler, darker sky and a slightly denser haze. CPU only.
- **Rain by day** (cycle 10, Brief SL): a noon shower looks like rain. The sun goes in (× (1 − 0.7 r), about 39 %
  of the clear noon sun at rain 0.8), the sky's flat light rises a little (× (1 + 0.1 r)), and shadows soften
  almost away (the key light's `shadow.intensity` = 1 − 0.7 r, a uniform value: nothing recompiles). The streaks
  are darker and bluer by day and more opaque (× 0.9 instead of × 0.6), and on tier Phone 1.4 × larger. Uniform
  values and constants only: the layer's shader sources are unchanged (a unit test hashes them) and snow looks
  exactly as before.
- **Wet ground:** the paths and the plaza darken and turn a little cooler while it rains (open ground less;
  nothing under water), through the same CPU recolour as the snow cover (1/16 steps, no shader, no draw call).
  The server replays the last 6 hours: about 40 minutes of steady rain (intensity 0.75; 30 at full
  strength) soaks the ground, and it dries over about 90 minutes. The payload carries `wetness` (0..1 on a 0.05 grid); clients ease towards it over about 60 s.
- **Sound:** a soft rain bed (filtered noise with a slow swell and sparse droplet ticks) on the ambience
  volume, muffled indoors; birds and insects go quieter while it rains.
- **Visual and audible only:** walking, jumping, building and snowmen never read it (`e2e:rain` check 5; the
  snow cover is the same with rain on or off).
- **Phone readings:** each reading now says whether snow or rain was falling (`precip`: `none` / `snow` /
  `rain`, shown in the preview as "Snow or rain falling") and the admin summary groups by it, so the owner can
  compare phone frame rates with and without falling snow before 1 March (decisions R1).
- Admin: `curl -X POST … -d '{"weather":"rain:0.8"}' https://<host>/api/admin/weather` (wet ground at 0.8
  at once in the payload); dev client only: `?weather=rain&weatherIntensity=0.8`.
- Measured (`perf:baseline --views town_square`, 1,982 pieces, software WebGL; frame calls / programs): rain:1
  High 567 / 56, Phone 567 / 55, Safe 304 / 44; snow:1 High 567 / 56, Phone 566 / 55 — rain costs what snow
  does. The default run (weather off) matches the committed reference exactly in all four views.
- Tests: `shared/test/rain.test.ts`, `server/test/weather.test.ts`, `client/test/rainLook.test.ts`,
  `client/test/snow.test.ts`, `client/test/audio.test.ts`, and `npm run build && npm run e2e:rain` (port
  `RAIN_PORT`, default 2719; 5 checks, desktop and Pixel 7). Screenshots: `docs/screenshots/rain/` (`RAIN_SHOTS`).

## Moderation and admin

Players can mute, block (server-enforced, persisted, manageable from Settings) and report other
players (reports include recent chat as evidence). Chat is sanitized and profanity-masked;
repeated rate-limit abuse triggers an automatic temporary chat mute.

Build floods (cycle 12, Brief BM) end the same way. `build_place`, `build_remove`, `build_clear` and
`build_edit_text` share the per-profile `build` bucket (8, 2/s); every 4 `rate_limited` refusals of one profile
within a minute (`BUILD_REFUSALS_PER_STRIKE` in `server/src/building/refusalStrikes.ts`) count as one strike
towards the same automatic mute as chat (8 strikes in 60 s → a 5-minute chat mute, a `chat_muted` notice and an
`auto:` sanction; one burst gives one mute, also across two sessions of one profile, and chat and build strikes
add up). So 32 refused build messages in a minute mute a client; the real client stops after its second refusal
in a drag, and the drag, room-drag and helper suites log no strike. Only `rate_limited` refusals count (not
`banned`, `world_cap`, `not_found`, …); a listed moderator's build flood counts too. Each strike writes one
server log line, `[building] build refusals reached a strike (<message>)`, with no id. To stop counting build
refusals, set `BUILD_REFUSALS_PER_STRIKE = 0` (one line).

With `ADMIN_TOKEN` set, send `Authorization: Bearer <ADMIN_TOKEN>` (or `X-Admin-Token`):

| Route | Purpose |
|---|---|
| `GET /api/admin/reports?limit=50` | player reports |
| `GET /api/admin/sanctions?active=1` / `POST /api/admin/sanctions` `{profileId, kind: 'chat_mute'\|'ban'\|'build_ban', minutes?, reason}` / `DELETE /api/admin/sanctions/:id` | sanctions (timed or permanent; `build_ban` = may play and chat, may not build) |
| `POST /api/admin/kick` `{profileId? , sessionId?, reason?}` | disconnect a player now |
| `GET /api/admin/players` | who is online |
| `POST /api/admin/gazette/compile` `{periodStart?, periodEnd?, replace?}` | compile a Gazette issue now (from real events only). Cycle 12 (Brief AL): an explicit period that already has an issue (exactly that start and end, among the latest 50 issues) answers `{ issue, existing: true }` with that issue and leaves the compile cursor alone, so a repeated or doubled request makes one issue; `replace: true` compiles a new issue as before. Explicit compiles run one at a time. Without a period (the scheduler's path) nothing changed |
| `GET /api/admin/notes?board=&limit=` / `DELETE /api/admin/notes/:id` | notices, guest-book and tide-log entries (moderation) |
| `GET /api/admin/build/pieces?owner=&limit=` | placed pieces, newest first (owner, kind, position, sign text) |
| `DELETE /api/admin/build/pieces/:id` | remove a piece and everything resting on it (owners get a notice) |
| `DELETE /api/admin/build/profiles/:profileId` | remove every piece a profile owns |
| `GET /api/admin/build/stats?bench=1&reset=1` | piece counts, validation timing, event-loop delay, snapshot size |
| `GET /api/admin/build/nature?profile=` | cleared bushes / rocks: who cleared what, when |
| `DELETE /api/admin/build/nature/:id` | make one cleared bush / rock grow back now |
| `DELETE /api/admin/build/nature/profiles/:profileId` | restore everything a profile cleared |

Players report a built piece (e.g. a rude sign) with the remove tool → Report on someone else's
piece; it goes through the normal report flow against the builder's profile, with the piece and its
text as details.

| `GET /api/admin/moderators` | `MODERATOR_PROFILES` with each id's validity, and the newest 200 moderator audit entries |
| `GET /api/admin/disk` (`?prune=dry`) | Brief DW: one readable line (volume, database, largest tables, the oldest event, events in the last 7 days, pruning state) and the numbers behind it; `?prune=dry` adds what the next nightly tidy-up would delete (counts only). At most one report per 10 s. Brief MM: also a `memory` block, `{ machineBytes, rss, heapUsed, heapTotal, external, arrayBuffers, peakSinceBoot, weekPeak, weekStart, warnPct, line, machineSource, backupFitsNow }`, with its own line: *"Memory: 340 MB of 1.0 GB (33 %); peak this week 360 MB (since Mon 30 Nov, 00:00 UTC); JavaScript heap 30 MB, outside the heap 203 MB (the Node process only). A backup would fit now."* The peak this week (ISO week, UTC) survives restarts (`world_kv` `housekeeping:memory_week`); the same line goes to the log once a UTC day beside the disk check. Numbers only, no player data. See docs/DEPLOY.md "If the machine runs out of memory". |
| `GET /api/admin/backup` | Brief DW: download `elsewhere-<date>.tar.gz`, a consistent copy of the whole world (built-in database only; `501` on a hosted Postgres — use `pg_dump`). One at a time (`409`), at most one per 10 min (`429`), refused (`413`) above `BACKUP_MAX_MB` or when the memory it needs would not fit (Brief MM: rss + 2 × the directory above 0.85 × the machine's memory, 870 MB on 1 GB; the disk report's `memory.backupFitsNow` says the same beforehand). Restore with `npm run restore-backup -- <file> <newDataDir>`; see docs/DEPLOY.md "Disk and backups". Never linked from the client. |
| `GET /api/admin/weather` / `POST /api/admin/weather` | The weather now and the admin override (see "Weather and seasons"). Cycle 10 (Brief MQ): the GET also returns `log`, the last 20 entries (newest last) of the **weather override log**: every forced weather with its time and source, `admin` (each successful POST, `{ reset: true }` included; a refused body logs nothing) or `env` (one entry at boot when `WEATHER_FORCE`, `WEATHER_FORCE_COVER`, `SEASON_FORCE`, `SEASON_PHASE_FORCE` or `FESTIVE_FORCE` is set). Kept in the world's key-value store (`weather:overrides`, the newest 500), so it survives restarts; it holds only the parsed override (no token, address or player). A failed write is logged and never fails the request. Never sent to a client. |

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

- **Cycle 11 (Brief SG, garden pieces for spring):** the flower bed, the window box and the resting planter were
  judged only on SwiftShader screenshots (desktop and Pixel 7 emulation, noon, `docs/screenshots/springgarden/`),
  never on a real phone or GPU; the recolour time was measured on this machine's CPU, not a phone's. Known limit:
  on a window's outer face the box hangs just under the wall's own small flower box (which, since SG-2, rests in
  winter too). The protocol bump (SG-2) was tested against a cycle 10 page on a local "deploy" (the 9b85599 server
  stopped, this one started on the same port and data dir), not a real Fly deploy; a page that never reconnects is
  in no room and is sent nothing, so no server change can reach it.
- **Cycle 11 (Brief JR, joining from a shared address):** measured only against a local production server with
  `TRUST_PROXY=1` and a spoofed `X-Forwarded-For` (`QA_PROBE_PORT=2764 node scripts/qa-probes-10.mjs --only sj`: 30
  joins from one address in 3 s with the page's own retry helpers). Behind the real Fly proxy, and behind a real
  school or carrier NAT, it is still untried. JR-2 (same cycle): every page load first POSTs `/api/session/guest`;
  with a valid saved session (it resumes a profile and makes nothing) that POST no longer spends the per-address
  `auth` bucket, while a POST without one (or with an invalid one) spends it as before (10 new guests at once, then
  one every 5 s; the 429 now says `…; try again in N s` with `Retry-After`). The page treats that 429 as "busy" too
  and keeps waiting for up to 180 s (30 brand-new guests on one address need (30 - 10) × 5 s = 100 s of refill).
  `sj` probe SJ-3, the page's whole path for 30 pages on one address: with saved sessions 30/30 in, the last after
  about 40 s (before JR-2: 13/30); brand-new 30/30, the last after about 107 s (before: 13/30). Real browser pages
  were used for one page only (SJ-2), the 30 are protocol clients following the page's retry rules.
- **Cycle 11 (Brief PO, phone overlays):** checked only in Pixel 7 emulation (headless Chromium, SwiftShader) at
  390x844 and 844x390 (`npm run e2e:overlays`); not on a real phone, WebKit / iPhone Safari, or other screen sizes
  and safe-area insets. Known limits: on a landscape phone the first-visit hint and card still stand over the
  character in the middle of the screen (the brief moved them on portrait only; there they are now hidden while a
  sheet is open; moved top-left in cycle 12, Brief PL); the toast stack's side is read from the character's projected position twice a second; the
  readings prompt (`PerfPrompt.tsx`, not moved) and the portrait card share the top-left corner if both ever show
  at once (the prompt needs minutes of play, the card goes within 16 s of a first visit; since cycle 12, Brief PL,
  the prompt waits while the hint shows). The map's "Now:" label over
  a place name was not reproduced in the re-shoot (it already goes through `placeLabels`) and was left unchanged.
- **Cycle 12 (Brief PL, phone arrival part two):** checked only in Pixel 7 emulation (headless Chromium,
  SwiftShader) at 390x844 and 844x390 (`e2e:overlays`, `e2e:arrival`, `qa-phone-11 --only po`); not on a real phone,
  WebKit / iPhone Safari, other sizes or safe-area insets. The landscape card is as tall as its lines; on a screen
  much shorter than 390 px it scrolls inside its slot above the joystick. The busy line was seen with a routed 429
  (`Retry-After: 2`) on the guest-session request, not behind a real shared network; a busy wait during a later
  rejoin keeps its own screens (`reconnecting`, not the entering step). `App.tsx`'s `Loading` ("Finding your way
  back…", autojoin test pages and returning players) is unchanged.
- **Cycle 12 (Brief TJ, suites under `--jobs 2`):** measured in Pixel 7 / 412x915 emulation only. Layout nit for the
  owner (accepted by ruling, not a defect): on a portrait phone with the first-visit hint and a 3-line "On the island
  today" card up, the stepped-down notice's box meets the zoom-out button's (42 x 5 px; every sampled point there is
  the button); with the hint gone it meets the rotate-left button's (42 x 20 px; the button draws over the notice's
  right end; older than TJ, backlog). The homedoor stray player-card sheet was never reproduced in the window, so
  which tap opens it is still unknown (the suite now logs B's last pointer downs when it closes one). The stepped-down
  notice's 20 s start when the HUD mounts, while an emulated phone under load is still building the world: the
  suite taps its Settings button 16-17.4 s in, so a slower machine can still lose `blank` 10 to that timer (no hold
  exists for the notice; a debug hold like `holdControlsHint` would be a client change, not made). Rain 5's new
  arrival rule (a hop that gives up within 0.12 m of a goal within 0.1 m) was matched by hand against the two failed
  walks' logs only (goals 0.063-0.064 m from the target, the walker 0.04-0.05 m short); no window run needed it.
- **Cycle 11 (Brief TQ, the town through the seasons):** the town's winter sprigs, berries and mulch beds and its
  spring flowers were judged only on SwiftShader screenshots (desktop and Pixel 7 emulation, noon,
  `docs/screenshots/townseasons/`), never on a real phone or GPU; the palette is a first pass for the owner's eye
  (`TOWN_BLOOMS = 'summer'` restores today's town; `summer-blooms-town-square-deep-winter-*.jpg` shows it). The
  recolour time was measured only under Pixel 7 emulation on this machine's CPU, not on a real phone. Snow on the
  cart, the fountain, trees and holiday decorations are unchanged by this brief.

- **Cycle 10 (Brief SL, seasons you can read):** the cool winter, the snowdrops, the green spring and the noon rain
  were judged only on SwiftShader screenshots (Pixel 7 emulation and desktop, noon, `docs/screenshots/seasonlook/`;
  the cycle 09 shots in `docs/screenshots/seasons/` and `docs/screenshots/rain/` were taken near golden hour, so
  compare with care), never on a real phone or GPU. The owner's glance at a January or February noon on the Pixel
  is the real test (`WINTER_LOOK = 'warm'` restores the cycle 09 look; `warm-town-square-deep-winter-*.jpg`,
  `warm-cove-meadow-{deep-winter,spring}-*.jpg` show it). Known limits: in the Town Square spring shows on the
  lawns only (the paving takes the same tint but barely changes, and no deciduous tree is in the spawn view); the
  ground's fresh green is stronger than the brief's start (amount 0.5 of `FRESH_GROUND`, ≈ (0.94, 1.12, 0.6) ×
  the baked grass at full share) because the brief's ≤ 0.35 did not read on a phone; two cycle 09 pins that held
  mid-spring at summer's look (`client/test/groundLook.test.ts`, `e2e:seasons` check 3) now hold it only for
  `'warm'`; the rain streaks read on the phone shot but are thin; the sun's rain factor is 0.7 r (the brief
  started at ≈ 0.65 r) so that rain 0.8 leaves the noon sun at ≤ 40 %. `e2e:seasonlook` moves its server's clock
  to 13 April 2027 with a Node preload (the admin phase always forces progress 0.5).

- **Cycle 10 (Brief SD, the Seed House garden):** the rules are unit-tested over real persistence with a short
  test day. Not verified: a garden over real days on the live world, how the plants read on a real phone screen,
  WebKit / iPhone Safari. A plot covered by a piece built after the server started stays in service until the next
  restart.
- **Cycle 11 (Brief GT, a garden you can read):** plant sizes are measured from the meshes' bounds through the
  page's own projection, not read from pixels, and on SwiftShader, not a real phone. A back-row plot (4-6) tapped
  from the front still ends at the edge of the front-row bed before it, covering that bed's plant on screen.
  House 4's roof hides 5 of 6 beds at one camera turn and House 5's roof all six at another (measured per turn by
  `e2e:gardenlook`; not changed this cycle: R7). The cycle 10 sizes are its shapes' heights at the page's
  measured scale, not a run of the cycle 10 build.
- **Cycle 12 (Brief GB, the bed map):** checked on SwiftShader (desktop 1440×900 and a Pixel 7 profile, also at
  390×844 and 844×390), not on a real phone or WebKit. The map's left-to-right order is the default camera turn's;
  after the player turns the camera the map keeps that order (it does not turn with the view). The roof and the
  back-row walk end are unchanged (cycle 11 R7).
- **Cycle 10 (Brief MQ, reports per profile, the seat-burst guard, the weather override log):** gathering reports
  now take the `report` bucket per profile, so a reconnect no longer gives a fresh allowance. **Player reports**
  (reporting a player from their card, `C2S.report` in the room) still take it **per session**: a reconnect gives a
  fresh 3 (rooms are not edited this cycle). That is bounded by the bucket itself (3, then one a minute) and, for
  new guests, by the per-address `auth` bucket (10 new guests, then one every 5 s); each report is one row an admin
  reads. The seat-burst guard was checked with protocol clients standing for other addresses through
  `X-Forwarded-For` on a local server with `TRUST_PROXY=1` (`npm run e2e:seats`, port `SEATS_PORT` 2725); not
  verified behind the real Fly proxy or a carrier NAT, where many real players can share one address (a school, a
  phone network): the 60-a-minute bucket is unchanged for them, but more than 10 joins in a moment from one
  address now wait (a 429 with `Retry-After`, and the client's own retry).
- **Cycle 10 (Brief MM, the server's memory and the whole-week Gazette):** measured only on a development machine
  (4 CPUs, 16 GB, heavily loaded by other work; `npm run memory-profile`, table in docs/DEPLOY.md) and checked with
  local production servers (`npm run e2e:memory`, unit tests). Not verified: the live Fly machine's memory, the
  weekly peak over a real week, whether `/sys/fs/cgroup/memory.max` holds a number on Fly (otherwise the machine's
  total is used, which on a 1 GB Fly machine is the same thing), a backup's memory on Fly, and the memory of a hosted
  Postgres (the line counts the Node process only). Measured here: 300-370 MB on an existing world, but 490-700 MB
(778 MB once) after the very first boot on an empty directory, until a restart or a backup. The weekly peak is rewritten at most once an hour and at a clean
  shutdown, so a crash can lose up to an hour's rise. A Gazette week with no significant event keeps every event of
  that week for its one "quiet" article (as before, but no longer capped at 5,000). With no planner statistics the
  paged read uses the `ts` index and sorts each page (each page reads the week's rows again; about 30 ms for 12,000
  here); after `ANALYZE` it walks the primary key from the oldest event, filtering by time (all older events once per
  compile). Neither is a full table scan per page; no index was added (R8).

- **Cycle 09 rain (Brief RA):** checked only in headless Chromium with software WebGL (SwiftShader; desktop and
  Pixel 7 emulation). Not verified: rain on real phones (the cost of the streaks and of a wet-ground recolour
  step on the owner's Pixel), the rain streaks (point sprites) in WebKit / iPhone Safari, and how the rain sound
  feels on phone speakers (the bed is synthesized and was tuned blind, measured only offline).

- **Cycle 09 (Brief VR, "Elsewhere was updated"):** checked with restarts of a local production server
  (`npm run e2e:update`, `BUILD_ID` standing in for a new client) in headless Chromium (desktop and Pixel 7
  emulation). Not verified: a real Fly deploy (whether the new `index.html` is served at once; Fly's proxy does not
  cache, but this was never observed) and the pill on the live world; the pill and card layout in WebKit / iPhone
  Safari and with real safe-area insets. Since cycle 09 QA, screens up to 440 px wide read "Updated · Reload"
  (at 390-430 px the full label ran under the "Elsewhere" wordmark); seen at 390x844 and on Pixel 7 emulation only.

- **Cycle 08 (Brief RS, resync after an automatic reconnect):** letters waiting, home-helper invitations and your
  menu's order counts (and a missed order note, shown once) come back right after a same-session reconnect;
  checked by `server/test/resync.test.ts`, `client/test/menuNoteDedupe.test.ts` and `npm run e2e:resync` (port
  `RESYNC_PORT` 2714, a TCP proxy on `RESYNC_PROXY_PORT` 2724 cut in front of a headless desktop Chromium page).
  Not tried: a real phone's network drop (Wi-Fi to mobile data, a tunnel), WebKit. Still lost in a drop (listed in
  ARCHITECTURE "Reconnection", not fixed): an open guest book's live updates, one-off notices, chat lines and
  the "your drink is finished" line. A drop longer than the 20 s grace is a fresh join, which sends everything.

- **Disk watch and backups (Brief DW):** the backup download and `scripts/restore-backup.mjs` were run only on
  local PGlite (`npm run e2e:disk`, unit tests): **not** on the Fly volume, not a full restore on Fly (the steps in
  docs/DEPLOY.md "Disk and backups" have not been rehearsed there), not with players on, and not with a large world
  (the dump's memory and event-loop stall were measured on a ~40 MB database directory only). The disk report on a
  hosted Postgres (`DATABASE_URL`) is untested. PGlite builds the whole backup in memory: during a backup the
  server's memory grows by up to about the database directory's size (measured here: 2–35 MB for a 39 MB
  directory whose download is 4.4 MB), and static file requests may wait a few hundred ms (the event loop itself
  stalled at most ~70 ms here). A backup needs roughly twice the database directory's size in free memory; on the 1 GB Fly
  machine the guard may refuse it (413) when the server is already near the limit, and the owner then retries at a
  quiet moment or uses a Fly volume snapshot. This has not been tried on the live machine.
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
  844x390) with synthetic touches: not on a real phone, not in WebKit / iPhone Safari. Its reach and comfort for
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
    `click` (until 600 ms after the lift) is now swallowed before the page sees it (`TouchControls.tsx`
    `swallowFollowUpClick`, for the action and jump buttons); checked by `e2e:jumpbutton` check 6 (it failed on
    the build before the fix: at 844x390 one tap left the chat open with a whisper target) and
    `client/test/jumpButton.test.ts`. Not tried on a real phone or in Safari.
   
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
- **Cycle 12 (Brief AL), the almanac:** checked against the model in unit tests and by `e2e:almanac` over a
  fortnight whose boot markers the suite writes before the first boot; the almanac over a real fortnight on a live
  server has not been seen. Granularity is a quarter hour: a 2-minute force marks that whole quarter hour "set by the
  keeper" (conservative), and season and phase forces count as forced too (they change the model's weather). Boots of
  a server without the almanac (a rollback in between) are known only from the override log's `env` entries; a gap
  with neither is not counted at all. The answer is cached per UTC hour, so today's hours move once an hour (a force,
  a boot or a new snowman shows at once). Real phones, WebKit and hosted Postgres not tried.
- **Cycle 12 (QA notes):** run on the merged tree (`e9d6ba0`) in headless Chromium (SwiftShader) only; nothing on a
  real phone, in WebKit / Safari, on hosted Postgres, behind the real Fly proxy or a carrier NAT, on a real Fly
  deploy, or over a real fortnight of almanac days.
  - *Fixed on `cycle12-qa` (test side only, no product change):* `e2e:gardenmap`'s `openStation` closes a player
    card a stray hop tap opened and tries again (see the QA paragraph under Testing).
  - *Probes* (`QA_PROBE_PORT=2772 node scripts/qa-probes-12.mjs [--only bm,bm0,al,alc,ab,gb,jb,old]`, own production
    servers, 12:07-12:27 UTC, load 0.2-1.5 except `jb`): **BM:** a 200-message flood of each of `build_place`,
    `build_remove`, `build_clear`, `build_edit_text` → 192 refusals, exactly one `chat_muted` notice and one `auto:`
    sanction per profile; 31 refusals in 60 s → 7 strikes, no mute, 32 → the mute; rejoining does not refill the
    bucket (10 of 10 refused 115 ms later); two sessions of one profile → one mute; a listed moderator's flood →
    muted; 64 junk frames all answered (56 rate_limited, counted); a 60 KB frame closes only its own connection
    (1009, the 16 KB transport limit), the server goes on; strike lines carry no id; `BUILD_REFUSALS_PER_STRIKE = 0`
    → no strike, no mute. **AL:** `/api/almanac` 401 without / with a bad or forged session; no id, name, token or
    address in the body; an admin force is "set by the keeper" at once and stays so after the reset; 45 requests at
    once → 28-29 200s and 16-17 429s (Retry-After 1), spoofed forwarding headers do not get round it, a fresh session
    on the same address shares the bucket; an env-forced boot is forced until the next clean boot;
    `WEATHER_ENABLED=0` → `enabled: false`, then shown as off hours; 70 restarts 8 h apart keep 60 boots (3,720
    bytes) and 14 days (1,680 bytes), `since` written once; another weather seed returns every stored day as stored;
    the schema has the same 18 tables and 123 columns as the cycle 11 candidate, new `world_kv` keys only
    `almanac:*`. `qa-probes-10 --only gz`: MM-5 holds (two explicit compiles of one week at once → one issue).
    **Abuse:** the admin compile 401 for no / wrong / near-miss token; ten explicit compiles of one period at once →
    one issue and nine `existing`, `replace: true` → a new issue, `replace: "true"` → the existing one; junk compile
    bodies answered, but `{"periodStart":1e20}` → 500 (a Postgres integer overflow; the cycle 11 server gives the same
    500: pre-existing, backlog); the almanac route ignores POST / DELETE, a long query and a 16 KB header. One player
    placing and removing one snowman five times raises the day's count by 5 (backlog). **GB:** map order 3 · 2 · 1 over
    6 · 5 · 4; a far cell walks (2.4 m) and opens plot 6 with the server 0.48 m from it; no other player's id or name
    in the map; `GARDEN_ENABLED=0` → "the garden is resting"; from the seed box no plot is within a tap's reach
    (nearest 0.97 m, the client interacts at once within 0.75 m), so a cell tap there walks a little first (backlog);
    the known leftover reproduced: plot 6's "Planted…" result shows on plot 2's sheet (backlog). **JB** (PL): 12
    brand-new Pixel 7 pages from one address through the real onboarding all got in (last after 57.8 s, load up to
    21 with twelve SwiftShader pages); none had to wait busy in this run, so the new entering line was not shown here
    (PL's own `pl-busy-entering-390x844.jpg` shows it); a returning page's reconnect after a restart never showed it.
  - *The cycle 11 candidate across a deploy* (`--only old`, `QA_OLD_ROOT` = `cycle11-recheck`, build 20e94a954c5f):
    `git diff` of `shared/src/config.ts` empty, protocol 2 on both; the cycle 11 client on the cycle 12 server joins
    (no `protocol_mismatch`, no Reload card), drags a row of 4 walls, takes / plants / waters, opens the Gazette's
    three tabs, zero console errors; a cycle 11 page open while its server stops and the cycle 12 server starts on the
    same port and data dir rejoins after 4 s without the Reload card (an update pill only); rollback: the cycle 11
    server boots the cycle-12-written data dir with the same 5 pieces and the planted plot, no error line, its old
    route answers `/api/almanac` 404 and the `almanac:*` keys are left as they were.
  - *Phones* (`QA_PHONE_PORT=2775 node scripts/qa-phone-12.mjs [--only pl,gb,al,wb]`, Pixel 7 at 390x844 and
    844x390, load 1.4-2.1): PL: the landscape hint and card top-left (hint 12,68-352,206, ending left of 358 px), clear
    of the character and every control; portrait too; the readings prompt forced due at 1.5 s never shows with the
    hint and shows after "Got it", clear. GB: both sheets, six cells uncovered, "Take a packet" and the plot's action
    above the fold in both orientations. AL: the four tabs and the day row on screen, text 9 px or more (in landscape
    the first day cell starts below the sheet's fold and reads after a scroll; backlog). WB: the frost town, the
    default, `mulch` and a junk value at tier phone and a forced safe: one WebGL context, no loss, town bare; frost's
    colours differ from the default, `mulch` and junk equal it (the default stays mulch).
  - *Screenshots* (`docs/screenshots/{gardenmap,almanac,overlays,townseasons/frost-*}`, noon, against cycle 11's):
    the bed map reads (stage words, "yours", "watered today"); the almanac's fortnight, "set by the keeper" and
    "weather off" notes read on a phone; the landscape card no longer covers the character. **WB frost verdict:
    the committed `frost-*` shots read as white flowers, not frost** — pale cream tufts on the beds and window boxes
    (the window boxes most), more like snowdrops or white blossom than rime; the default stays mulch (owner D1; a
    real-phone look still decides).
- **Cycle 11 re-check (`69ecb1c`):** headless Chromium (SwiftShader) only, a local "deploy" (the 9b85599 server
  stopped, this one started on the same port and data directory), not a real Fly deploy; nothing on a real phone.
  The unknown-kind guard was tried with one invented kind on a patched server, not with a real later catalog. The
  container restarted twice: the first, about 08:16 UTC, stopped a full pass (started 04:22, load 1.8-21) at `townseasons` (50 of 53 suites
  done, every one green but `upstairs` 3/5 and `blank` 10/11; not counted, rerun from the start); the second
  stopped the rerun in `roofs` at about 08:43 UTC (5 done, kept as segment 1). Nothing else was lost: logs, worktree and build
  survived both. The full pass is segmented, not one sitting.
- **Cycle 11 (QA notes):** run on the merged tree in headless Chromium (SwiftShader) only; nothing on a real phone,
  in WebKit / Safari, on hosted Postgres, behind the real Fly proxy or a carrier NAT, or on a real Fly deploy.
  - *Fixed on `cycle11-qa` (test side only, no product change):* `e2e:all` no longer passes `E2E_URL` to e2e-player
    (it ran against the `--with-ui` server); the `--affected` suite map sends `client/src/world/bloomLook.ts` (the
    town's palette, imported by `seasonLook.ts`, `arch/kit.ts` and `Architecture.tsx`) to the town suites, not only
    `springgarden` (an under-run); `e2e:seedhouse` keeps a 60 s garden day under the full render profile.
  - *Open tab across the deploy (finding, needs a ruling):* a cycle 10 page (9b85599's client) left open on the
    cycle 11 server errors when someone places a flower bed or window box: "[net] handler for build_placed failed
    TypeError … (reading 'param')", the unknown piece stays in its index and every later build change throws in
    `syncHalos` ("Something went wrong: TypeError … (reading 'light')", the red line on screen, lamp halos no longer
    refreshed); removing one throws too. Other pieces still arrive and draw, the player walks, Reload fixes it; a
    reload (snapshot rows) skips the new kinds as R3 expected. *Fixed on `cycle11-sg2`:* the protocol version is
    now 2, so that page is refused on its rejoin after the restart and shows the outdated card with Reload (no
    TypeError, no further joins; Reload runs the new build, which draws both kinds), and live build updates skip a
    kind missing from the catalog (never indexed; removal and halos unaffected). The `st` probe now follows that
    path: `QA_OLD_CLIENT_DIST=<9b85599 client/dist> node scripts/qa-probes-11.mjs --only st` (its checkout's server
    runs first; `QA_OLD_ROOT` overrides where it is).
  - *Probes* (`QA_PROBE_PORT=2766 node scripts/qa-probes-11.mjs [--only jr,jb,sg,st,tq,gt,cd]`, own production
    servers): JR (`TRUST_PROXY=1`, protocol clients with the page's own retry rules): 30 joins from one address in
    3 s all in, the last after 41.9 s; 50 all in, the last after 83.6 s (of the 90 s the page keeps trying: little
    room); 70 POSTs in 1 s give 10 seats and 60 429s; the 429 text says "try again in 2 s" = `Retry-After`, nothing
    else; with `TRUST_PROXY` off 30 POSTs with spoofed headers count as one address (10 / 20). `qa-probes-10 --only
    sj`: 30/30 (last 40.2 s), a real page got in after 8 s, brand-new identities 30/30 (last 104.1 s). JB (real pages): 12 brand-new Pixel 7 pages at 390x844 from one address within 3 s all reached the world, the first after 28-30 s and the last after 37.4-37.7 s (two runs, load 2.5-18: twelve SwiftShader pages); two pages per run were refused a new guest ("too many new guests from this address; try again in 2 s") and waited "busy" behind the calm "Finding your way back…" screen (`jb-waiting-busy-390x844.jpg`), no console error.
    SG: a window box refused on a plain wall and a doorway (`mount_blocked`), placed under curtains on the same face,
    placed by a helper on the owner's window wall (hosted by the owner) and refused on the owner's plain wall; 30
    placements in a burst: 8 placed, 22 `rate_limited` (the existing per-profile `build` bucket); those refusals do
    not reach the automatic mute (the build path never called `noteRateLimited`; pre-existing, backlog). TQ: a
    `TOWN_BLOOMS = 'summer'` build in deep winter registers no town templates and keeps every town and piece colour
    at baked (desktop and phone). GT: take / plant / water from 30.2 m → `too_far`; a keyboard walker 0.37 m from a
    seed still sees it drawn and on screen. CD: a world written by the 9b85599 server (82 pieces of 56 of the 62
    kinds, a planted seed) opens on the cycle 11 server with the same 82 rows and the seed; a flower bed, a window box
    and a seed survive a cycle 11 restart.
  - *Phones* (`node scripts/qa-phone-11.mjs [--only po,town,box]`, 390x844 / 844x390 and desktop): the Town Square
    in deep winter at noon at tier phone (portrait and landscape), a forced safe and on desktop: bare stage, one WebGL
    context, no context loss, no console error. PO's known limits confirmed: in landscape the first-visit hint
    covers the character (centre hit: the hint); with the readings prompt forced due at 1.5 s it draws over the hint
    and card in the top-left corner (in play the prompt needs minutes and the card goes within 16 s). A window box
    under a window rests (bare) in deep winter, under the window piece's own built-in box, which kept its summer
    flowers; its ghost on a plain wall said "Not on that wall — try a plain wall" (the refusal for every
    `windowOnly` piece, curtains too). *Both fixed on `cycle11-sg2`:* the built-in box rests too, and the refusal
    says "Window box needs a wall with a window" (curtains: "Curtains need a wall with a window"), the same from the
    ghost, the status strip and the server (`--only box` now checks it). PO's six findings re-shot in run A (`e2e:overlays`): portrait clear
    of the character; the map "Now:" label not reproduced; landscape as above.
  - *The garden* (`GARDENLOOK_EXTRA_SHOTS=1 node scripts/e2e-gardenlook.mjs`, 6/6): seed 10.3 px, sprout 14.5 px,
    bud 25.4 px on Pixel 7; a walker at plot 3 ends 0.16 m from the plot 2 and 3 beds and its figure covers plot 3's
    seed; at camera turn 2, 5 of 6 beds are under House 4's roof (R7; options in the backlog).
  - *The merge gate* (`--affected`, R4): a bad base, no base, an unknown untracked path and a git error each run every
    suite; a missing map entry exits 2; a clean HEAD runs the smoke set (4 of 51); `client/src/world/Garden.tsx` maps
    to seedhouse and gardenlook; `shared/src/joinRetry.ts` (unmapped) runs everything; the SG merge (it touches
    `catalog.ts`) runs everything. A real run on this branch, `--affected HEAD~1` with a docs-only last commit (README, DEPLOY.md, backlog): the smoke set only, acceptance 17/17, phone 11/11, update 5/5, seats 5/5 in 10m 17s (47 suites skipped, load 0.9-4.1); `--affected HEAD~2` (the scripts commit: `e2e-all.mjs` and `scripts/lib/**` are always-full paths) lists every suite.
  - *Screenshots* (`docs/screenshots/{townseasons,gardenlook,springgarden,overlays}`, no restyle): deep winter in the
    square reads cold and quiet; the bare beds read on a phone as dark soil with brown seed heads on green sprigs,
    close to dead flowers rather than mulch, and the cart's red berries on green read like summer roses (a taste
    call for the owner, D2; `TOWN_BLOOMS = 'summer'` reverts); late-winter snowdrops and spring tulips read. SG's
    `pieces-deep-winter` shots predate TQ, so the town around the pieces still shows summer flowers (backlog).
    `gardenlook-phone-at-bed`: a tree canopy partly hides the beds.
- **Cycle 10 (QA notes):** run on the merged tree in headless Chromium (SwiftShader) only; nothing on a real phone,
  in WebKit / Safari, on hosted Postgres, behind the real Fly proxy or on a real Fly deploy.
  - *Fixed on `cycle10-qa` (test side only, no product change):* `e2e:all` no longer retakes the seasonlook shots;
    e2e-ui clicks an interactable as soon as a click picks it (the fountain); `e2e:phone` closes the roof toast;
    `e2e:seasons` 4 resamples summer when a keeper changes the frame; `screenOf` names what covers a target;
    `qa-probes-08` IP-4 expects the seat-burst guard (first 429 at the 11th POST) and its rate-limit groups use their
    own data directories; `qa-probes-09` DW-9 names a 1 GB machine; `perf-baseline` prints `info()` / `breakdown()`
    per view and has a garden view for `--views`.
  - *Abuse probes* (`QA_PROBE_PORT=2750 node scripts/qa-probes-10.mjs [--only sb,gr,wl,mm,gz,sj,gc,gd]`; `--only dr`
    with `QA_DEPLOY_DIST_B` is the deploy rehearsal): everything held but the first note. Seat burst: 70 POSTs from
    one address give 10 seats, spoofed headers and an IPv6 /64 count as one address. Gathering reports: 3 per
    profile across 3 reconnects. Weather log: a refused body logs nothing, a padded 10 KB override logs only the parsed
    override, 600 overrides keep 500 and show 20, no token, never in a client frame. Memory: no / wrong / near-miss token 401, no player data, the
    backup guard at 0.85x of the limit refuses and at 1.2x allows. Gazette: 5,001 and 7,500 events compile whole in
    about 0.1 s; the due week compiled twice at once makes one issue, but each explicit admin compile adds one (backlog).
    *Shared address (note):* 30 players starting within 3 s from one address (`TRUST_PROXY=1`, the client's own
    fresh-join retries): 19 got in, the last after 18.3 s; 11 gave up after their 5 retries at 16.8-17.9 s with
    "too many join attempts"; the 119 POSTs, all in the first minute, also spent the 60-per-minute bucket (a POST
    right after: 429, Retry-After 2 s); a real page from the address got in 6 s later (backlog). *Covering a plot:*
    90,240 placements (47 kinds x 4 rotations on a 0.5 m grid within 4 m of the seven stations, every level held to
    the footprint rule): none passes within 1.0 m of a station, the nearest accepted footprint is 2.2 m away, so a
    covered plot cannot be made through the game and its start-up check was not exercised. Garden: out of reach from the
    spawn, other spaces and upstairs; one packet a garden day across a reconnect and a restart; the age rule; junk
    payloads; a flood (the bucket, then the auto-mute); build-ban and ban; two sessions of one profile: all hold; two guests from one address count as two waterers (by design, R14); no id,
    waterer or time in 300 garden frames; Gazette lines carry counts only.
  - *Phones* (`node scripts/qa-phone-10.mjs`, 390x844 and 844x390, 9/9): one prompt at a time, no panel over a control,
    the pill on one line. A planted seed is about 3 px tall (2 px in landscape), a sprout 7-10 px, a bud 12-18 px;
    House 4's blue roof hides the beds at two of four camera turns; the arrival card covers the way west from the
    spawn until "Got it" (backlog rows).
  - *Screenshots* (`docs/screenshots/seasonlook/`, `docs/screenshots/seedhouse/`, no restyle): deep winter reads cold
    (frosted grey-blue, green pines); late-winter snowdrops read as white tufts on a phone; spring and summer tell
    apart only side by side; noon rain on a phone reads as rain (thin streaks, softer shadows). The garden beds and
    the daffodils read on a phone; sprouts are specks.
  - *Perf two-state result:* not reproduced in 23+ measurements: phone always 49 programs / 549 calls in rain, safe
    38 / 322, the shadow map at 512 on phone, with repeated views in one browser context (a tier kept in
    localStorage), a cold Vite cache, load 3.7-3.9 and keepers in and out of frame (they change a few calls, not
    180). A view centred on the garden gives the reduced shape (phone 44 / 471, safe 34 / 218), so the likeliest
    cause is a run whose camera or player was elsewhere; recording the view position is a backlog row.
- **Cycle 09 (QA notes):** run on the merged tree in headless Chromium (SwiftShader) only; nothing on a real phone,
  in WebKit / Safari, on hosted Postgres, behind the real Fly proxy or on a real Fly deploy.
  - *Fixed on `cycle9-qa`:* a listed moderator's own `mod` flood no longer counts towards the general auto-mute
    (cycle 08 finding; anyone else's flood still does, a moderator whose session no longer verifies too); one burst
    of refusals now gives one automatic mute, not several (a 30-request take-down burst gave two `chat_mute`
    sanctions and two notices, a 60-message chat burst six); the update pill's short label now applies up to 440 px.
  - *Abuse probes* (`node scripts/qa-probes-09.mjs [--only td,wx,pr,mo,dw,vr,wet]`, own production servers): every
    one held. TD: a guest with no pieces and a profile with only a crate get `removed 0`; 7 junk payloads (array,
    string, null, huge / negative `reqId`, keys naming another owner) answer `ok, removed 0` and touch nothing; a
    burst of 30: 8 answered (the one tree removed), 22 `rate_limited`, the refusals reach the auto-mute (one mute),
    nobody else's pieces change; a take-down after leaving is ignored. Weather admin: `monsoon` / `7` → 400,
    `rain:2` clamps to 1, reset clears a forced phase, `RAIN_ENABLED=0` refuses rain (400) and sends overcast with
    wetness 0, env `WEATHER_FORCE=rain:0.8` with rain off is ignored with a warning. Readings: `precip` `hail`, `1`
    and an object are dropped (the reading kept), `rain` kept, a 10 KB field 413 like any other. DW: with no
    `ADMIN_TOKEN` both admin routes are 404; with one, no / wrong / near-miss tokens 401; 45 disk reports at once
    from one address: 1 answered, 44 `429`; two concurrent backups 200 / 409, a third a minute later 429 with
    Retry-After; the backup holds neither the admin token nor the session secret; restored into a fresh directory
    (a second restore into it refused) the server boots with the same 4 pieces; `BACKUP_MAX_MB=1` 413; the memory
    guard refuses (413) with the server held at about 1.1 GB RSS by a preload; `PRUNE_TRIVIA_DAYS=0`, `-3`, `abc`
    leave pruning off with one warning. VR: `/api/health` carries `buildId` (= `client/dist/build-id.txt`); a
    `BUILD_ID` with `../`, a space, 200 characters, `;` or empty is ignored; after a mismatching restart a page shows
    the pill and does not navigate by itself in 2 minutes. MO: a listed moderator's 30 `mod` actions give 6 then
    `rate_limited` and no mute; a registered non-moderator's are refused and muted once. Wetness: with the weather
    model on (spring, a seed raining at intensity 0.51) a connected page's wetness went 0.35 → 0.40 after 176 s in
    the same session with 0 rejoins, kind and intensity unchanged; a protocol client saw the same.
  - *Phones* (`node scripts/qa-phone-09.mjs`, Pixel 7 emulation at 390x844 and 844x390, 15/15): with the readings
    prompt and the take-down note both due, the readings prompt shows alone; the take-down note gets its turn after
    it is answered; the update pill (one line) and then a gathering start note show with nothing over the joystick,
    jump, camera buttons or bottom nav, and every control's centre hits that control. Spring rain at tier phone: the
    layer after 8 s, 600 particles, one WebGL context, no context loss; at tier safe no layer. Seen in its shots: after
    a restart the place-name banner ("Town Square", fading) draws over the take-down note for a moment (cosmetic).
  - *1 March:* `e2e:weather`, `e2e:seasons` and `e2e:rain` with every Node process's clock moved to
    2027-03-01 10:00 UTC (a `Date` preload; the browsers kept the real date): the server's payload says spring and
    not festive, seasons 5/5, rain 5/5 (a page 86 days behind the server still rains, dries and walks right); weather
    5/6, its check 1 (the page's server clock within 250 ms) failing only because the browser was not moved. The
    phase on that date is `early_spring` at progress 0. Not tried: a real machine clock crossing midnight on 28
    February.
  - *Deep winter subset* (`E2E_WEATHER=on SEASON_PHASE_FORCE=deep_winter WEATHER_FORCE=snow:0.8
    WEATHER_FORCE_COVER=0.6`): `snow` 5/5, `winterlights` 5/5, `seasons` 5/5, `takedown` 5/5, `phone` 11/11,
    `arrival` 5/5; `weather` 4/6 because the outer phase force reached its server (it clears every other force;
    fixed on `cycle9-qa`, 6/6 then with these settings and with defaults). Load 1.3-5.6. The full `e2e:all` was not
    run with these settings.
  - *Seasons and rain screenshots* (docs/screenshots/seasons, rain; desktop and phone), looked at, not restyled: the
    Town Square looks nearly the same in every phase (mostly paving; planters and the flower cart do not change);
    the meadow shots are all taken near 17:00 golden hour, which hides the phases' colours; deep winter without snow
    reads as a hay-coloured field rather than winter, with snow cover it reads as winter; late winter's snowdrops are
    white dots too small to read on a phone; spring looks like summer. Daytime rain shows thin streaks on desktop and
    almost none on a phone, under hard sunlit shadows that contradict it; rain at dusk reads well (dark, wet sheen).
  - *Timing:* the slowest named unit tests (stairsRoute, joinLimits, meadow, helpers, margins, roofOutline, terrain,
    mapLabels) took at most 2.2 s of vitest's 5 s in 3 full runs (250 / 240 / 249 s, load about 5 during them): about
    2.3x slack.
- **Cycle 08 (QA notes):** run on the merged tree in headless Chromium (SwiftShader) only; nothing on a real phone,
  in WebKit / Safari, on hosted Postgres or behind the real Fly proxy.
  - *Abuse probes* (`node scripts/qa-probes-08.mjs [--only ip,mo,pr,ga,rl,rs,ga2]`, own production servers): every
    one held. Address limits: 25 guest POSTs with a spoofed first `X-Forwarded-For` entry get 10 then 429 with
    `TRUST_PROXY` on; with it off, spoofed `Fly-Client-IP` / last-hop headers are ignored (10, then 429); a junk
    `Fly-Client-IP` falls back to the last hop; 20 tokenless joins from one address: 10, then "too many new guests
    from this address", and the REST guest route then answers 429 too (one bucket); 70 matchmake POSTs: the
    first 429 is #61; a forged internal address header does nothing. MO: every action from a guest, a registered
    non-moderator, a listed guest id or a logged-out session is `not_moderator` with nothing changed and nothing
    added to the audit ring; 9 junk payloads `bad_request` / `reason_required` (audited); on another moderator
    `other_moderator`, on yourself `self`; a burst of 30 gives 6 then `rate_limited`; `ADMIN_TOKEN` appears in
    neither `client/dist`, 14 response bodies nor 704 websocket frames. PR: 3 readings per profile per day, 300 a
    day in all (200 guests x 3 stored 300); 3 KB and a 10 KB field 413, deep nesting 400, no session 401; control
    characters stripped, unknown keys dropped, no id / IP / user agent stored, times to the hour. The 2,000-entry
    ring and the 90-day drop were checked by unit tests only. GA: too new, muted and build-banned posters refused (a
    banned player is kicked and cannot rejoin); titles over 48, masked-only and zero-width-only refused, zero-width
    inside stripped; past, under 15 min ahead, past 7 days and non-numeric times refused; someone else's home
    `no_home`; the 31st world gathering and the 201st "I'll come" `full`; a gathering hidden by a block is
    `not_found`; a forged `gatheringStarting` from a client reaches nobody and the client is dropped. Rate limits
    (rest, gathering, mod, report) refuse and recover; repeated gathering or mod abuse auto-mutes. RS: 60 resync
    requests in 3.3 s gave 3 weather resends.
  - *Phones* (`node scripts/qa-phone-08.mjs`, Pixel 7 emulation at 390x844 and 844x390, 12/12): with the arrival
    card, the readings prompt and a gathering start note all due, at most one prompt toast shows at a time (the
    gathering note wins, the readings prompt comes back after it) and no prompt, card or hint covers the joystick,
    the jump button, a camera button or the bottom nav; the action button was not on screen in these states and was
    not measured. At tier phone and at a forced safe tier, every panel, the own card and Edit character kept one
    WebGL context and one canvas. Reviewed by eye: the arrival card covers the screen centre (the own character)
    in portrait; in landscape the gathering note covers the upper half of the character and a name tag; with the
    Settings sheet open in landscape the arrival card stays up beside it, cut off by the sheet; in the cycle 08
    review shots the Edit character Cancel / Save bar overlaps the "Bottom" heading and its chips, and the map's
    "Now:" labels overlap place names slightly. All cosmetic, not fixed.
  - *Found, not fixed:* gathering reports share the per-session report bucket, so a reconnect starts a fresh one
    (the same as player reports); a moderator acting quickly can be auto-muted by the general abuse rule (6 actions
    and then strikes); each matchmake request reserves a seat without a session, bounded only by the 60 per address
    per minute; `e2e-ui`'s own walk helper clicks the ground part-way to a target and knows nothing of the roof rule
    (one failed run of three, not reproduced); `scripts/lib/browser.mjs`'s hop gives up with `last null` and no reason
    when every tap near the target is on a roof (FT-owned, so not changed here).
  - *Not run:* the full `e2e:all` with `--jobs 2`; `e2e:menu` / `e2e:glaze` under heavy load after the fixes; the
    `COMB_LEGACY_DATA_DIR` upgrade check; `perf:baseline` compare against the committed reference (only the
    measure-only tier runs); full-quality (`E2E_GFX=full`) runs.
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
- **Rain and snow weather are placeholders** (typed, not rendered).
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
  network. Cycle 08 QA: 40 clients with `--spread-addresses` and `TRUST_PROXY=1`, 0 corrections in four runs
  (event loop p99 13-14 ms); the address limits themselves were not load-tested from real separate addresses.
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
