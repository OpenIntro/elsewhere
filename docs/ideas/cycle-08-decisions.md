# Cycle 08 — Vetting decisions: moderation, readings, gatherings, arrival, leftovers

Date: 2026-12-03. **The owner approved the slate as recommended in `cycle-08-proposals.md`:** QL, MO, PR,
GA, AR and JB. The orchestrator added two small briefs, RS (resync after reconnect) and FT (flaky tests).
This file turns the eight into binding briefs. It is written to be read cold: a builder needs nothing
else, apart from the code.

Base: `b9debe0` on `ccr-7453f353-ir8uso` (after the winter cycle 08w). The proposals were written on
`463b8e1`, before the cycle 07 click fixes (`d328f71`), the phone graphics work (`0deacf8`, `113c7c2`)
and the whole winter cycle. Every item below was re-checked against `b9debe0`. This was a read-only pass:
nothing was built, tested or launched.

Checked:
- `README.md` (Environment variables, Graphics modes, Controls, Moderation and admin, Future features,
  Not verified), `docs/ARCHITECTURE.md`, `docs/ideas/{cycle-07-decisions,cycle-08w-decisions,cycle-08-proposals}.md`;
- client: `player/{picking,input,PlayerSystems,TouchControls,jumpState,indoorClick}.ts(x)`,
  `game/{gfxTier,gfxDiagnostics,contextRegistry,GameCanvas,SafeCanvas,device,perf}.ts(x)`,
  `characters/{CharacterPreview,FlatPreview}.tsx`, `ui/{Onboarding,Hud,CustomizationScreen,toasts,localState}.ts(x)`,
  `ui/panels/{PlayerCard,SettingsPanel,GazettePanel,MapPanel,HomeHelpers,CustomizePanel}.tsx`,
  `net/{connection,letters,menu,weather,index}.ts`, `build/{sync,homes,BuildUi,BuildableOverlay}.ts(x)`,
  `state/{settingsStore,uiStore}.ts`;
- server: `services.ts`, `env.ts`, `http/{api,admin}.ts`, `moderation/index.ts`, `rooms/{RoomContext,WorldRoom}.ts`
  (routing only), `building/index.ts` (`remove`, `adminRemove`, `sendSnapshot`, menu tallies and notes),
  `homes/{index,helpers}.ts`, `letters/index.ts`, `weather/{index,timeSync}.ts`, `activities/{index,repository}.ts`,
  `collective/rules.ts`, `memory/index.ts`, `persistence/{index,migrations}.ts`;
- shared: `protocol.ts`, `config.ts` (`rateLimits`), `memory.ts`, `index.ts`;
- tests and tooling: `client/test/buildableOverlay.test.ts`, `scripts/{e2e-glaze,e2e-menu,e2e-weather,e2e-all}.mjs`,
  `scripts/lib/{browser,phone}.mjs`, `package.json` (suite ports up to 2707, plus the weather proxy 2713).

Sizes are for one builder: **S ≤ 1.5 builder-days, M 2-4.** Each brief has at most one browser suite
of ≤ 5 checks (desktop + Pixel 7 touch through `launchBrowser`). Builders run only typecheck, unit
tests, their own suite (twice in a row) and anything their acceptance names. One combined QA run uses
section 7.

**No migration in the whole cycle** (#8 stays free). Every brief fits `world_kv`, `activity_notes`, the
existing `reports.status` column or memory. No brief edits `server/src/persistence/*`, `server/src/rooms/*`,
`shared/src/world/*` (QL's House 4 item excepted, under its own rule), the collision, jump or movement
rules, or the recorded movement fixtures.

---

## 1. Summary

| Code | Name | Size | Merge slot | Can start | Must wait for |
|---|---|---|---|---|---|
| **QL** | Leftovers: roof tap, intro tap, House 4 pocket, no second WebGL context on phones | M (3) | 1 | now | — |
| **FT** | Flaky tests: `e2e:glaze`, `e2e:menu` check 5, the overlay timing test | S-M (2) | 2 | now | merges after QL (both touch the tap handler) |
| **JB** | A jump button on phones | S (1) | 3 | now | — |
| **RS** | Resync after an automatic reconnect: letters, helpers, menu tallies | S (1) | 4 | now | — |
| **MO** | Moderate from inside the game | M (3) | 5 | now | — |
| **PR** | Phone readings (opt-in performance reports) | S-M (2) | 6 | now | — |
| **GA** | Gatherings: "I'll come" | M (3.5) | 7 | now | merges MO's main before finishing (moderator removal button) |
| **AR** | A warmer arrival on phones | S-M (2) | 8 | now | **must merge after GA** (the "next gathering" line) |

Total about 17.5 builder-days. **All eight start in parallel from `b9debe0`.** Merge order is the slot
order. Every builder merges `main` (the integration branch) into their branch before finishing and
re-runs typecheck, unit tests and their suite after that merge.

**Changes to the proposals' merge order** (QL, MO, PR, GA, AR, JB) and why:
- FT goes second: its suites (`e2e:menu`, `e2e:glaze`) are regression suites every other brief's QA
  depends on, and its possible product fix sits in the same tap handler as QL's roof fix (QL first).
- JB moves from "any time" to third: it is small and owner-requested, and it touches the settings store
  and `SettingsPanel.tsx` before MO and PR do, which keeps those merges trivial.
- RS goes before MO and GA: all three add lines to `server/src/services.ts`; the smallest first.
- QL no longer touches `PlayerCard.tsx` (see QL item 4), so the QL→MO ordering reason is gone; QL stays
  first because FT follows it.

---

## 2. What changed since the proposals (item by item)

Marks: **needed** = still needed as proposed; **done** = already in the tree (cited); **changed** = still
needed but the brief below differs from the proposal.

### QL
| Item | Mark | Evidence / change |
|---|---|---|
| 1. Roof tap walks you inside | **needed, changed** | `PlayerSystems.tsx` tap → `storeyFromScreen` → `groundFromScreen` marches to the ground under the roof, then `walkTo` routes in through the door. Still true. `d328f71` made `pickStorey` test ground-storey floors, so **built** roofed houses now have the same defect (a tap on a built roof lands on the floor inside). The brief covers town buildings **and** built roofed rooms. |
| 2. Intro skip tap lands on "Log in" | **needed** | `Onboarding.tsx` `Intro`: skip is `onPointerDown`, the following `click` lands on `AuthChoice`. Also the 2.6 s auto-advance can put the choices under a finger already on its way down. |
| 3. House 4 back-garden pocket | **needed** | No fix or analysis in the tree or the docs since the proposals. Reproduce first; capped. |
| 4. One WebGL context on phones | **half done, changed** | `0deacf8`/`113c7c2`: tier `safe` already shows the flat preview in the world (`gfxTier.ts` `previewCanvasInWorld: false`; `CharacterPreview.tsx` l.135-143), and phones only create the world context after onboarding released the preview's (`contextRegistry.ts`, `GameCanvas.tsx`). Tier `phone` (the default on phones) still opens a second context for the profile card and Edit character. The proposal's "scissored second scene in the world canvas" is **dropped**: the preview's studio lights would compile new program variants of the character material (light count is part of the program key) on the tier that lost its context compiling shaders. Replaced by: flat portrait on the card, and on phones "Edit character" previews your look **on your own character in the world**. `PlayerCard.tsx` is no longer touched by QL (the rule lives in `CharacterPreview.tsx`). |

### MO
| Item | Mark | Evidence / change |
|---|---|---|
| Moderator list from `MODERATOR_PROFILES` | **needed** | Not in `env.ts`. Owner Q1: only the owner's registered account. |
| Room handlers through a service hook, `WorldRoom.ts` unedited | **needed** | The pattern exists twice now: `building/index.ts` `routeMenuOrders` and `weather/timeSync.ts` `routeTimeSync` (`matchMaker.getLocalRoomById(ctx.roomId).onMessage`). |
| `building.remove` accepts "owner or moderator" | **changed** | Not needed: a moderator removal is its own action calling the existing `building.adminRemove` (cascade, owner notices, stand-ups). `server/src/building/index.ts` is not edited by MO. |
| Resolve sets `reports.status` to `'resolved'` | **changed** | The stored type is `'open' | 'closed'` (`persistence/index.ts` `StoredReport.status`; column has no CHECK). MO writes `'closed'`, through `persistence.sql` in a new MO file, not by editing the persistence module. |
| Audit via a `world_events` kind | **changed** | World events feed World Memory and the Gazette. MO audits to a `world_kv` ring plus one server log line; readable through `GET /api/admin/moderators`. |
| Reports panel as a new panel | **changed** | A "Moderation" section inside Settings (visible to moderators only): no new `uiStore` panel kind and no `Hud.tsx` edit. |
| Remove-tool label in `client/src/build/actions.ts` | **changed** | The remove card is in `BuildUi.tsx` (`SelectedCard`, l.541-575: Remove if yours, Report if not). MO adds its button there. |
| "Your island id" in Settings | **needed** | `AccountSection` shows name/kind only. |

### PR
| Item | Mark | Evidence / change |
|---|---|---|
| Frame-rate meter | **done** | `client/src/game/perf.ts` `frameReadout()` (fps, p50, p95, calls, triangles over 300 frames); shown by `SettingsPanel.tsx` `PerformanceLine`. PR reads it. |
| Device facts (tier, dpr, canvas, WebGL version, GPU renderer, MSAA, shadow map) | **done** (collected locally) | `client/src/game/gfxDiagnostics.ts` (`diagnosticsOf('world')`, `readContextFacts`) and `gfxTier.ts` (`useGfxTier.getState().current`). PR **reuses** both; it must not read `WEBGL_debug_renderer_info` itself. |
| Payload builder, prompt rule, endpoint, storage, admin read | **needed** | Nothing sends anything today ("Nothing is sent anywhere", README Graphics modes). |

### GA
| Item | Mark | Evidence / change |
|---|---|---|
| Whole feature | **needed** | No gatherings code. `activity_notes` (`activities/repository.ts`) and `GET/DELETE /api/admin/notes` exist as proposed. |
| RSVPs in `world_sets` | **changed** | `WorldStateRepository` has no remove-from-set, so "I'll come" could not be undone. RSVPs are one `world_kv` JSON row per gathering. |
| Gazette template "N people gathered at the Café for …" | **changed** | World event kind `'gathering'` already exists (spontaneous crowds, `collective/index.ts` l.396). GA appends a new kind `'gathering_held'`. The Gazette line names the place and the count, **not the player-written title** (a title removed by moderation must not live on in a compiled issue). |
| "my home" as a place | **changed** | Offered only when the poster's home is **pinned on the map** (already public). An unpinned home's position is private (homes are unpinned by default). |
| Start note through the toast queue | **changed** | It needs a "Show me" button, so it is a custom toast like `InviteToast`/`LetterToast` in `Hud.tsx` `Toasts()`, one mount line. |

### AR
| Item | Mark | Evidence / change |
|---|---|---|
| Touch hint text | **needed** | `Hud.tsx` `ControlsHint` still says "Joystick to walk", "Tap the round button to interact". |
| "On the island today" card, `/api/today` | **needed** | Not in the tree. `/api/health` already returns the online sum. |
| Fountain line | **changed** | The fountain counts distinct people **cumulatively** toward the next stage (`collective/rules.ts` l.64-76: one contribution per person per world-day, stages need contributions and distinct people). The line says "The fountain is waiting for at least N more people", never "today". |
| "Keep your place" | **changed** | Settings → You already has "Keep your place · Create account" (`SettingsPanel.tsx` `AccountSection`). AR's one-time note opens that, it builds no second account form. |
| Next gathering via `S2C.gatheringNext` | **changed** | AR gets it from GA's server service inside `/api/today` (no extra message). |

### JB
| Item | Mark | Evidence / change |
|---|---|---|
| Jump button | **needed** | `TouchControls.tsx` has the joystick and the action button only. The action button exists **only while there is a prompt** (or seated), so the jump button gets its own fixed slot above where the action button sits. |
| Send path | **done** | `jumpState.ts` `requestJump(yaw?)` (Space and double-tap use it; `null` = the way you face). JB calls it; `input.ts` is not touched. |
| "Show jump button" setting | **needed** | Not in `settingsStore.ts`. |

### RS (new) — claims verified in code
- **True:** after `room.onReconnect` (same session), `connection.ts` l.448-457 emits `'resumed'` and sends
  `C2S.timeSync {t, resync: true}`; the server answers with the current `S2C.weather`
  (`weather/timeSync.ts` l.43-49). `build/sync.ts` l.176-179 sends `C2S.buildSync` on `'resumed'`.
- **True:** `C2S.buildSync` → `WorldRoom.ts` l.514 → `building.sendSnapshot` (l.912-921) sends the snapshot
  chunks — the first carries `unlocked` (Workshop styles) whenever any are unlocked (l.952-953; the client
  resets to `new Set(s.unlocked ?? [])`) — and then calls the `onSnapshotSent` listeners, of which
  `homes/index.ts` l.244 sends `S2C.homes` (`sendAll`). **So buildSync does restore the homes list and the
  Workshop unlocks.**
- **True:** `S2C.lettersWaiting` is sent only on join (`letters/index.ts` l.322-328) and on change (l.246);
  `S2C.homeHelpers` only on join (`homes/helpers.ts` l.340-347), on `list` and on change (`push`);
  `S2C.menuTally` only when the owner opens their own menu (`building/index.ts` l.1225-1235) and with the
  once-a-minute order note (`flushMenuNotes`, `sendToOwner`). A push sent while the socket is down is
  lost (the weather fix rests on the same fact), and nothing resends these on resume. A lost **note** is
  gone for good (`takeNote` zeroes `pending`).
- The client stores already accept unsolicited pushes (`letters.ts`, `HomeHelpers.tsx`, `menu.ts`), so RS
  is mostly server-side and reuses the existing `resync: true` request: **no new message**.

### FT (new)
All three failures are reproducible in principle; the root causes are not yet known. Hypotheses from code
reading are in the brief; the builder must confirm with evidence before fixing.

### Re-derived: what is already done and needs nothing
- Space jumps (and stands you up when seated) — `input.ts` `keyAction`, cycle 07 JP.
- Double-tap on a used thing is dropped — `input.ts` `UsedTapGuard` (`d328f71`); FT revisits its window.
- Avatar preview never blanks the page; Safe tier is already flat in the world (see QL 4).
- Frame meter and local GPU diagnostics (see PR).
- Weather resync after reconnect (`73e2698`).

---

## 3. Binding rules (every brief; restated where they bite)

1. **No secrets in the client.** No API key, database credential, `SESSION_SECRET` or `ADMIN_TOKEN`
   reaches a browser, a client bundle, a client response or a log line a client can read.
2. **Authentication, validation, access control and rate limiting on everything new.** Every new C2S
   message: a joined player, a plain-object payload, typed and length-capped fields, a per-profile rate
   limit, refusals answered with a typed result. Every new REST route: a session (`Authorization:
   Bearer <session>`) or the admin token, the `rest` per-IP limit, a body ≤ the router's 16 KB.
3. **Server authority.** Shared world state and every important player action are decided on the
   server. Client flags (a "moderator" row, a hidden button) are conveniences, never permissions.
4. **No simulated multiplayer.** Never represent single-player or simulated behaviour as working
   multiplayer. **No randomly generated characters, scripted bots, fake online counts or fabricated
   activity.** AR's "signs of life" are real data only; GA never invents attendees or RSVPs.
5. **Player text** is sanitized (`sanitizeText`), filtered (`filterText`), length-capped, refused while
   the author is chat-muted or banned, reportable with server-built evidence, and removable by admin
   (and, after MO, by moderators).
6. **No paid or external services or infrastructure.** No push, no email, no third-party analytics,
   no CDN calls, no hosted database. Everything runs in the one server process on the one Fly machine,
   stored in PGlite on its volume (or the existing optional Postgres path, which must keep working).
7. **No migration.** If a builder finds one unavoidable, they stop and report; the orchestrator rules
   and names a single owner for migration #8.
8. **Phones.** No new shader programs and no new real-time lights on tier `phone` or `safe`; nothing new
   compiled, uploaded or drawn in the world's first frame on phones; every new on-screen control checked
   with `elementFromPoint` at 390×844 and 844×390 against the joystick, the action button, the jump
   button (after JB), the camera buttons, the toasts and the bottom nav. Desktop and touch both covered.
9. **Commits:** local only, on your own branch/worktree; never push. Each message ends with the line
   `Claude-Session: https://claude.ai/code/session_01FyN1vNSEQg5PzZMCp1zjZW`; no Co-Authored-By line,
   no model names.
10. **When blocked:** stop and report (what, where, what you tried). Never work around a refused
    permission, never weaken a test or a rule to make it pass, never edit a file outside your list without
    an orchestrator ruling. Editing another brief's test is allowed only where this file says so.
11. **Never touch (all briefs):** `server/src/rooms/*`, `server/src/persistence/*`, `shared/src/collision.ts`,
    `shared/src/levels.ts`, `shared/src/jump.ts`, `shared/src/building/*`, every movement fixture
    (`shared/test/fixtures/*`, `server/test/fixtures/*`), `client/src/world/*`, `shared/src/weather.ts`.
    `shared/src/world/*` only under QL item 3's rule. `scripts/lib/*` only by FT (others add helpers inside
    their own suite file).

---

## 4. Shared interface (binding)

Names, types and places below may not change without an orchestrator ruling. A brief may add **optional**
fields to its own types. Payload types live in **new per-brief shared files**; `shared/src/protocol.ts`
gets only the message names, the `S2CPayloads` entries and the API paths.

### 4.1 `shared/src/protocol.ts` additions (append-only, each at the end of its object, in merge order)

```ts
// C2S (append after `timeSync`):
  /** Brief MO: a moderator action (server checks the session's profile against MODERATOR_PROFILES every time). */
  mod: 'mod',
  /** Brief GA: gatherings — post / rsvp / unrsvp / cancel / list / report. */
  gathering: 'gathering',

// S2C (append after `timeSync`):
  /** Brief MO: sent only to moderator sessions, right after join: { moderator: true }. Non-moderators get nothing. */
  modStatus: 'mod_status',
  /** Brief MO: the answer to one C2S.mod. */
  modResult: 'mod_result',
  /** Brief MO: open reports / active sanctions, answer to listReports (moderator sessions only). */
  modReports: 'mod_reports',
  /** Brief GA: the gatherings this session may see (on join, on change, on list). */
  gatherings: 'gatherings',
  /** Brief GA: the answer to one C2S.gathering. */
  gatheringResult: 'gathering_result',
  /** Brief GA: "starting now" note, to each online profile that said "I'll come". */
  gatheringStarting: 'gathering_starting',

// S2CPayloads (append): one entry per S2C name above, typed with the per-brief files below.

// API (append after adminWeather):
  /** Brief MO: admin GET — the moderator list (with validity) and the recent moderator audit. */
  adminModerators: '/api/admin/moderators',
  /** Brief PR: POST one performance reading (session required). */
  perfReading: '/api/perf-reading',
  /** Brief PR: admin GET ?since=&limit= readings + medians; admin DELETE wipes them all. */
  adminPerf: '/api/admin/perf',
  /** Brief AR: GET the "On the island today" aggregates (session required). */
  today: '/api/today',
```

RS changes one existing type (a different region): `MenuTallyPayload.note` becomes
`{ orders: number; text: string; at?: number }` — `at` = server ms when the note was first sent (optional,
appended; used by the client to drop a resent duplicate).

Merge conflicts in these objects are resolved **keep every line**, in merge order.

### 4.2 New shared files (one owner each; one `export * from './<file>.js';` line appended to `shared/src/index.ts` per file)

**`shared/src/modTools.ts` (MO)**
```ts
export type ModSanctionKind = 'chat_mute' | 'ban' | 'build_ban';
/** The only durations a moderator may pick (minutes; null = permanent, ban only). */
export const MOD_DURATIONS: Record<ModSanctionKind, readonly (number | null)[]> = {
  chat_mute: [60, 1440], build_ban: [1440, 10080], ban: [1440, 10080, null],
};
export type ModActionPayload =
  | { action: 'sanction'; profileId: string; kind: ModSanctionKind; minutes: number | null; reason: string }
  | { action: 'lift'; sanctionId: string }
  | { action: 'kick'; profileId: string; reason?: string }
  | { action: 'removePiece'; pieceId: string }
  | { action: 'removePieces'; profileId: string }
  | { action: 'removeNote'; noteId: string }
  | { action: 'listReports' }
  | { action: 'resolveReport'; reportId: string; note?: string };
export type ModRefusal = 'not_moderator' | 'bad_request' | 'rate_limited' | 'not_found' | 'self' | 'other_moderator' | 'reason_required' | 'failed';
export interface ModResultPayload { action: ModActionPayload['action']; ok: boolean; reason?: ModRefusal; text: string; removed?: number }
export interface ModStatusPayload { moderator: true }
export interface ModReportWire { id: string; ts: number; reason: string; targetProfileId: string; targetName: string; reporterName: string; details: string; evidence: string[] }
export interface ModSanctionWire { id: string; profileId: string; name: string; kind: ModSanctionKind; reason: string; createdAt: number; expiresAt: number | null; createdBy: string }
export interface ModReportsPayload { reports: ModReportWire[]; sanctions: ModSanctionWire[] }
export const MOD_REASON_MAX = 200;
export const MOD_NOTE_MAX = 200;
```

**`shared/src/gatherings.ts` (GA)**
```ts
export type GatheringPlace = 'town_square' | 'cafe' | 'town_hall' | 'workshop' | 'waterfront' | 'cove_meadow' | 'home';
export const GATHERING_PLACES: readonly GatheringPlace[];
export const GATHERING_TITLE_MAX = 48;
export interface GatheringWire {
  id: string;
  title: string;            // the server's sanitized + filtered text
  place: GatheringPlace;
  /** For place 'home': whose home (its pin must be visible to this viewer). */
  homeOwnerId?: string;
  startsAt: number;         // server UTC ms (multiple of 5 min)
  endsAt: number;           // startsAt + CONFIG.gatherings.durationMinutes
  postedBy: string;         // poster's display name (as in chat)
  mine: boolean;            // this viewer posted it
  going: number;            // "I'll come" count (real profiles)
  iAmGoing: boolean;
  /** Only when mine: the names of those who said they'd come. */
  goingNames?: string[];
}
export interface GatheringsPayload { gatherings: GatheringWire[] }   // upcoming + live, soonest first
export type GatheringPayload =
  | { action: 'post'; title: string; place: GatheringPlace; startsAt: number }
  | { action: 'rsvp' | 'unrsvp' | 'cancel'; id: string }
  | { action: 'list' }
  | { action: 'report'; id: string; reason: ReportReason };
export type GatheringRefusal = 'bad_request' | 'rate_limited' | 'too_new' | 'muted' | 'banned' | 'title' | 'place' | 'no_home' | 'time' | 'one_each' | 'full' | 'not_found' | 'blocked';
export interface GatheringResultPayload { action: GatheringPayload['action']; ok: boolean; reason?: GatheringRefusal; text: string; id?: string }
export interface GatheringStartingPayload { id: string; title: string; place: GatheringPlace; homeOwnerId?: string; endsAt: number }
/** Pure check used by client (form) and server (authority): title after trim, place, time window. */
export function validateGathering(p: { title: string; place: GatheringPlace; startsAt: number }, nowMs: number, cfg?: typeof CONFIG.gatherings): GatheringRefusal | null;
```

**`shared/src/perfReading.ts` (PR)** — the exact payload (section PR lists the consent text):
```ts
export const PERF_READING_VERSION = 1;
export type BrowserFamily = 'chrome' | 'safari' | 'firefox' | 'samsung' | 'edge' | 'other';
export interface PerfReadingPayload {
  v: 1;
  fps: number; p50Ms: number; p95Ms: number; frames: number;   // perf.ts frameReadout()
  calls: number; triangles: number;
  tier: 'high' | 'phone' | 'safe'; tierReason: 'auto' | 'chosen' | 'stepped-down';
  quality: 'low' | 'medium' | 'high';
  dpr: number; deviceDpr: number;
  canvasW: number; canvasH: number;            // device px
  viewW: number; viewH: number;                // CSS px, rounded to 10
  device: 'phone' | 'desktop';                 // device.ts isPhone
  browser: BrowserFamily; browserMajor: number;
  webgl: 1 | 2; msaa: boolean; shadowMap: number;
  /** Only when the player ticked "Include my graphics chip name". ≤ 120 chars. */
  gpu?: string;
}
/** Pure server-side validation/clamp: null = refuse. Never echoes unknown keys. */
export function cleanPerfReading(raw: unknown): PerfReadingPayload | null;
export const PERF_READING_MAX_BYTES = 2048;
```

**`shared/src/today.ts` (AR)**
```ts
export interface TodayResponse {
  /** Profiles whose last_seen_at is within the last 24 h (the viewer included). */
  visitors24h: number;
  /** Players connected now, summed over rooms (as /api/health). */
  onlineNow: number;
  /** The latest Gazette issue's own headline (server-written), or null. */
  latestGazette: { id: string; title: string } | null;
  /** Distinct people the fountain still needs for its next stage (null at the last stage). */
  fountainNeeds: number | null;
  /** GA's next upcoming gathering this viewer may see, or null (also null before GA merges). */
  nextGathering: { title: string; place: GatheringPlace; startsAt: number } | null;
}
```
(AR imports `GatheringPlace` from GA's file after GA merges; until then AR declares the field as
`{ title: string; place: string; startsAt: number } | null` and narrows the type when it merges GA.)

### 4.3 Config (`shared/src/config.ts`; append-only)

- `rateLimits` (append after `jump`, in merge order):
  `mod: { capacity: 6, refillPerSecond: 0.2 }` (MO, per profile),
  `gathering: { capacity: 4, refillPerSecond: 0.1 }` (GA, per profile).
- `gatherings` block (GA, after `weather`): `{ titleMax: 48, leadMinutes: 15, horizonDays: 7, durationMinutes: 60,
  stepMinutes: 5, maxUpcomingPerProfile: 1, maxUpcomingWorld: 30, maxGoing: 200, maxGoingPerProfile: 10,
  minAttendance: 2, minProfileAgeMinutes: 30, attendanceTickMs: 5000, refreshMs: 30000 }`.
- MO, PR, AR, JB, RS, FT, QL add no config block.

### 4.4 Environment variables (`server/src/env.ts` own block each, `.env.example`, README env table rows)

| Variable | Brief | Default | Meaning |
|---|---|---|---|
| `MODERATOR_PROFILES` | MO | (unset = no moderators) | Comma-separated profile ids. A listed id that is missing or a **guest** profile is ignored with one warning line at boot. Set on Fly with `fly secrets set MODERATOR_PROFILES=<your island id>` (restarts the server). |
| `GATHERINGS_ENABLED` | GA | on | `0`/`false`: no posting, no list (the panel says gatherings are paused). |
| `GATHERING_MIN_PROFILE_AGE_MINUTES` | GA | 30 | Owner Q3. Tests: 0. |
| `GATHERING_LEAD_MINUTES` | GA | 15 | Tests: 1. |
| `GATHERING_DURATION_MINUTES` | GA | 60 | Tests: 2. |
| `PERF_READINGS_ENABLED` | PR | on | `0`/`false`: the route answers 404, Settings hides "Send this reading", the prompt never shows. |

### 4.5 Client stores and modules

| Module | Owner | Exposes |
|---|---|---|
| `client/src/net/moderation.ts` (new; one `import './moderation.js';` in `client/src/net/index.ts`) | MO | `useModStore` `{ moderator: boolean; reports: ModReportWire[] \| null; sanctions: ModSanctionWire[] \| null; result; pending }`, `modActions.{sanction,lift,kick,removePiece,removePieces,removeNote,listReports,resolveReport}`, reset on `'joined'`, `reports`/`sanctions` cleared on `'joined'` and when the Moderation section closes; `snapshot().mod` = `{ moderator, reports: count, pending }` (no report text in the snapshot). |
| `client/src/net/gatherings.ts` (new; one import line in `net/index.ts`) | GA | `useGatheringsStore` `{ list: GatheringWire[]; result; starting: GatheringStartingPayload \| null }`, `gatheringActions`, `snapshot().gatherings` (ids, going counts, starting). |
| `client/src/ui/promptSlot.ts` (new) | **PR creates it, verbatim below; GA and AR import it after PR merges, and until then copy nothing — they branch, then merge main** | see 4.6 |
| `client/src/ui/perfReport.ts` (new) | PR | `buildReading(includeGpu): PerfReadingPayload`, `browserOf(ua): {browser, browserMajor}` (pure), the prompt rule, its own storage key `elsewhere.perfPrompt.v1` via `safeStorage`. |
| `client/src/ui/TodayCard.tsx`, `client/src/ui/keepPlace.ts` (new) | AR | the card, and the pure "when to offer" rule. |

### 4.6 `client/src/ui/promptSlot.ts` (PR writes exactly this; GA and AR use it)

Only one custom prompt toast (gathering start, keep-your-place, phone reading) shows at a time; higher
priority first. The existing `InviteToast` and `LetterToast` are untouched; the new prompts also stay
hidden while either of those is showing (each new toast reads `useHelpersStore` invites and the letter
toast's own state as `LetterToast` does).

```ts
import { create } from 'zustand';
export type PromptId = 'gathering' | 'keepPlace' | 'perfReading';
const PRIORITY: Record<PromptId, number> = { gathering: 0, keepPlace: 1, perfReading: 2 };
interface PromptSlotState { wanting: PromptId[]; want(id: PromptId, on: boolean): void }
export const usePromptSlot = create<PromptSlotState>()((set) => ({
  wanting: [],
  want: (id, on) => set((s) => ({ wanting: on ? (s.wanting.includes(id) ? s.wanting : [...s.wanting, id]) : s.wanting.filter((w) => w !== id) })),
}));
/** True when `id` wants the slot and no higher-priority prompt does. */
export function slotTurn(wanting: readonly PromptId[], id: PromptId): boolean {
  return wanting.includes(id) && wanting.every((w) => PRIORITY[w] >= PRIORITY[id]);
}
```
Until PR merges, GA and AR develop against a local copy **in their own branch under the same path with
identical contents**; when merging main they take main's file (identical) — if it differs, main wins.

### 4.7 Browser suites and ports (new suites only; `package.json` + `scripts/e2e-all.mjs` one line each, after `festive-build`, in port order, `ifExists: true`; keep every line on conflict)

| Suite | Brief | Port env, default | Notes |
|---|---|---|---|
| `e2e:leftovers` | QL | `LEFTOVERS_PORT` 2708 | |
| `e2e:moderate` | MO | `MODERATE_PORT` 2709 | |
| `e2e:readings` | PR | `READINGS_PORT` 2710 | |
| `e2e:gatherings` | GA | `GATHERINGS_PORT` 2711 | |
| `e2e:arrival` | AR | `ARRIVAL_PORT` 2712 | |
| `e2e:resync` | RS | `RESYNC_PORT` 2714, `RESYNC_PROXY_PORT` 2724 | 2713 is the weather suite's proxy |
| `e2e:jumpbutton` | JB | `JUMPBUTTON_PORT` 2715 | |
| (none) | FT | — | edits `e2e:glaze`, `e2e:menu` and one unit test |

Existing suites run with weather and festive off unless asked (`scripts/lib/server.mjs`, cycle 08w R12).

### 4.8 Server service seams

- **MO:** new `server/src/moderation/moderators.ts`: `createModeratorTools({ persistence, moderation, building,
  activities, moderatorIds, now? }): ModeratorTools extends RoomHooks` with `isModerator(profileId): boolean`
  (true only for a listed id whose stored profile is `kind === 'registered'`, re-read from the session's
  profile on every action), `list(): {profileId, name, valid}[]`, `audit(limit): ModAuditEntry[]`.
  `ServerServices.moderators: ModeratorTools`; appended to `hooks` after `weather`.
- **GA:** new `server/src/gatherings/index.ts`: `createGatherings({ persistence, moderation, homes, memory, worldId,
  options, now? }): GatheringsService extends RoomHooks` with `nextFor(viewerProfileId): { title, place, startsAt } | null`
  (AR uses it) and `list()`. `ServerServices.gatherings: GatheringsService`; appended to `hooks` after
  `moderators`.
- **RS:** `WeatherService.onResync(fn: (ctx: RoomContext, sessionId: string) => void): () => void` (new
  method), fired from the existing `resync: true` branch of `createTimeSyncHandler` under its existing
  1-per-second limit. `LettersService.sendWaiting(ctx, sid): Promise<void>`; `BuildingService.resendMenuState(ctx, sid): Promise<void>`.
- **PR / AR:** routes only (`http/api.ts`, `http/admin.ts`) plus their own modules
  (`server/src/http/perfReadings.ts`, `server/src/memory/today.ts`).

`server/src/services.ts` edit regions, in merge order: RS one statement after `building.setSeasonal(...)`;
MO create + `ServerServices` field + hooks entry; GA create + field + hooks entry. The `hooks: [...]`
array: keep every element, order `..., letters, weather, moderators, gatherings`.

---

## 5. Briefs

### Brief QL — Leftovers: roof tap, intro tap, House 4 pocket, no second WebGL context on phones (M, 3)

**What the player gets.**
1. Tapping or clicking the roof of a closed building from outside walks you to its door and stops you
   **outside**, facing it, where the door prompt shows. A tap on open ground past the roof still walks there.
2. Tapping to skip the title can no longer press "Log in" or "Create an account" by accident.
3. Tap-to-move routes no longer end in, or get swallowed by, the pocket in House 4's back garden.
4. On a phone, opening someone's player card or "Edit character" no longer starts a second 3D view next
   to the world.

**Rulings (QL).**
- **Roof = the building.** A camera ray that meets a closed roof before it meets the ground resolves to
  "approach the door": town buildings (`BUILDINGS`; closed = you are not inside it — use the same test as
  `isHiddenIndoors`/`roofFade`; enterable buildings walk to their door's `outside` point from `INTERIORS`,
  non-enterable ones (Houses 4-5) to the door interactable's spot) and built roofed rooms (a `roof`-layer
  piece not hidden by the built cutaway: walk to the outside of that room's doorway, 0.8 m out along its
  normal; a room without a doorway: the nearest walkable point outside the wall facing you). The roof volume
  is the building's oriented footprint from the wall top to the ridge (town: `height` + the roof rise the
  renderer uses; built: the roof pieces' footprints and heights). A tap on the roof of the building you are
  **inside** is unchanged (the roof is open, the cutaway already handles it). `indoorClick.ts` is unchanged.
- **Intro:** the choices ignore pointer activations for **350 ms after they appear**, however they
  appeared (skip tap or the 2.6 s timer); keyboard focus and Enter are unchanged. Implemented in
  `Onboarding.tsx` (`Intro`/`AuthChoice`), not with a global listener.
- **House 4:** reproduce first (scripted: the tap-to-move targets that fail, with `navGrid` and
  `isWalkable` evidence). Fix it client-side in `client/src/player/navigation.ts` (never route into a
  dead-end pocket you are not in) **unless** the only fix is a collider change; then the cycle 07
  fixture procedure applies (`scripts/rerecord-movement-fixtures.mjs`, the 1.5 m diff rule) and QL stops
  and reports before re-recording anything. **Cap: 0.5 builder-day.** If not fixed by then, write the
  reproduction into README "Not verified" and park it (that is an acceptable outcome).
- **One context on phones:** `gfxTier.ts` `tierSettings('phone').previewCanvasInWorld` becomes `false`.
  `CharacterPreview.tsx` opens a canvas only when `previewCanvasInWorld` **or** the world is not running
  (`useUiStore` `phase !== 'playing'`), so onboarding keeps its 3D preview on phones (the world is not
  created until onboarding releases it). The player card on phone/safe tiers shows the flat portrait
  (`FlatPreview`, no "Try 3D again" button, no reason line). **Edit character on phone/safe tiers** shows
  no preview canvas: the Customize sheet opens at peek height and your own character in the world wears the
  draft look live (a local-only appearance override read by `LocalPlayer.tsx`; nothing is sent until Save;
  Cancel/close restores; the existing sheet framing keeps your character above the sheet; the ↺ ↻ buttons
  turn the view). Zero new programs: the same character materials, new geometry only. Desktop (tier `high`)
  keeps today's 3D previews in both places.
- Fallback for Edit character if the in-world preview cannot meet its acceptance in 1 day: the flat preview
  (as Safe has today). Report which shipped.

**Scope / files owned.** `client/src/player/picking.ts` (new `roofFromScreen` + pure `pickRoof` for tests),
`client/src/player/PlayerSystems.tsx` (tap handler: one branch after the player/interactable picks and before
`storeyFromScreen`; one debug query `roofFromScreen`), `client/src/player/navigation.ts` (only if item 3 needs
it), `client/src/player/LocalPlayer.tsx` (the appearance override read only), new
`client/src/characters/previewLook.ts` (the override store), `client/src/characters/CharacterPreview.tsx`,
`client/src/game/gfxTier.ts` (`previewCanvasInWorld` for `phone` only), `client/src/game/GameCanvas.tsx`
(one `registerDebugSection('contexts', () => liveContexts())` line), `client/src/ui/Onboarding.tsx`,
`client/src/ui/CustomizationScreen.tsx`, `client/src/ui/panels/CustomizePanel.tsx`, new
`client/test/roofPick.test.ts`, `client/test/introTap.test.ts` (pure timing helper), new
`scripts/e2e-leftovers.mjs`, `package.json` + `scripts/e2e-all.mjs` (one line each), README (Controls row
"Click / tap … building", Graphics modes table row for Phone, Not verified), ARCHITECTURE (one paragraph
in "Indoor clicks" or its picking section). `shared/src/world/*` only under item 3's rule.

**Must not touch.** `PlayerCard.tsx` (MO), `client/src/player/input.ts` (FT), `TouchControls.tsx` (JB),
`indoorClick.ts`, `client/test/gfxTier.test.ts` assertions other than the one phone-tier field (update
`previewCanvasInWorld` for phone there; nothing else).

**Hard constraints (each with a test).**
1. A roof tap never yields a path whose goal is inside that building; the door prompt target is the
   building's door when the walk ends.
2. Clicks on interactables through an open cutaway, on the door itself and through a doorway are unchanged
   (`e2e:interiors`, `e2e:posthouse`, `e2e:built-interiors` pass unchanged).
3. No pointer activation reaches an `AuthChoice` button within 350 ms of the choices appearing.
4. On tiers `phone` and `safe` with the world running, `snapshot().contexts` never lists more than one
   context (`world`), whatever panels open; `__ELSEWHERE_WORLD__.info().programs` is unchanged by opening
   the player card and Edit character and trying three looks.
5. Movement fixtures and `worldDataHash` unchanged (unless item 3 took the collider path with an
   orchestrator ruling).

**Acceptance.**
1. Unit: `roofPick.test.ts` (ray meets the Café / Town Hall / House 4 / a built hut roof → that building's
   approach point; a ray past the eave → ground; inside the building → unchanged; a roof hidden by the cutaway →
   unchanged); `introTap.test.ts`; `gfxTier.test.ts` updated field; the existing `indoorClick` and
   `pathfinding` tests unchanged and green.
2. `npm run e2e:leftovers` (port 2708), twice in a row, **five checks**:
   1. Intro, desktop and Pixel 7: a tap/click at the spot where "Log in" will appear, made during the title
      and again exactly as the choices appear (timer path): the choices show, no credentials form opens.
   2. Desktop: a click on the Café roof from the square → you stop outside the Café door (server position
      within 1.2 m of the door's outside point, never inside), the door prompt shows; a click on open ground
      just past the roof's far eave walks there.
   3. Pixel 7: a tap on a built roofed hut's roof (staged with the builder's own token, as other suites) → stop
      outside its doorway; a tap through the doorway into the hut still walks in.
   4. Pixel 7 (tier phone): open your own card, another player's card and Edit character, try three looks,
      Cancel: `snapshot().contexts` is `['world']` throughout, programs unchanged, flat portrait shown on the
      cards, your in-world character wore each look and is back to the saved look after Cancel. Desktop: the
      3D preview canvases still mount.
   5. House 4: the reproduced failing route now succeeds (or, if parked, the check asserts the documented
      behaviour and the README line exists); zero console errors on every page.
3. Screenshots `docs/screenshots/leftovers/`: Edit character on Pixel 7 (in-world preview), the player card
   on Pixel 7 (flat portrait), the roof-tap stop outside the Café (desktop).

**Non-goals.** Doors that close; any change to what a door tap does; desktop previews; the onboarding 3D
preview; a new 2D avatar renderer.

**Regressions QA must watch.** `e2e:interiors`, `e2e:posthouse`, `e2e:built-interiors`, `e2e:blank` (checks
1-2: preview faults and "Try 3D again" in onboarding), `e2e:phone`, `e2e:ui`, `e2e:homedoor`.

---

### Brief FT — Flaky tests (S-M, 2)

**What it fixes.** Three tests that fail without a code change:
- `npm run e2e:glaze` fails about 1 run in 3: `could not use station_workshop_kiln: not on screen` (B, the
  Pixel 7 page, in `scripts/lib/phone.mjs` `useThing`).
- `npm run e2e:menu` check 5 fails about 4 runs in 9: B's phone double-tap on the menu board walks B out of
  the shop.
- `client/test/buildableOverlay.test.ts` "one cold rebuild of the full disc takes under 25 ms in Node"
  fails when the machine is loaded.

**Rulings (FT).**
- **Evidence before fixes.** For each, first make the failure diagnosable (log what the failing assertion
  needs: for the kiln, the projected point, `elementFromPoint` tag/test id at it, `snap().target`, B's
  position, open panels and toasts; for the double-tap, each tap's event `downAt`/`upAt`, the
  `UsedTapGuard` decision, the route taken, the camera's easing state). Run until you have at least two
  failing runs' logs. Write the root cause into the commit message and README "Not verified" (cycle 08 QA
  notes) in one paragraph each.
- **Hypotheses to test first** (from code reading, not verified):
  - kiln: `useThing` only accepts a screen point whose `elementFromPoint` is the canvas. On the phone the
    kiln's anchor can sit under a HUD element (the round action button while B stands at the anvil-side
    target, a world-event toast from a project stage, the bottom nav) or behind A. If so, the helper should
    try the other anchor heights / nearby screen points that `pick` resolves to the kiln (as `e2e-menu`'s
    `pickSpot` does) **and** wait for `cameraSettled`; it must still tap a point that really picks the kiln.
  - double-tap: `UsedTapGuard.repeats` uses `DOUBLE_TAP_MS` (300 ms) from the first tap's **up** to the
    second's **down** (event times). In headless runs at a few frames per second the second `touchscreen.tap`
    can start > 300 ms after the first ended; it is then a fresh world tap, and the menu sheet that opened
    in between has re-framed the camera so the same screen point is now the ground outside. **If the logs
    confirm this, it is a product defect** (a slow phone or an impatient player hits it too): fix it in
    `input.ts` `UsedTapGuard` with its own window `USED_TAP_GUARD_MS = 600` (still within `DOUBLE_TAP_PX`
    of the used tap; the jump double-tap window stays 300 ms) and drop the tap also while the camera is
    still easing from the sheet's re-frame that the used tap caused. Unit-test the new rule in
    `client/test/jumpInput.test.ts` or `tapTiming.test.ts` (existing assertions unchanged).
  - overlay: absolute wall-clock under load. Replace the 25 ms absolute bound with **(a)** a deterministic
    work bound: `computeOverlay` reports counters (cells classified, terrain samples, zone tests — an
    optional `stats` field on `OverlayCache`, no behaviour change) and the test asserts exact or tight upper
    bounds for the cold disc and for a 1.2 m step; **and (b)** a relative timing bound: the cold rebuild's
    best-of-nine time ≤ K × the best-of-nine time of a fixed reference loop measured interleaved in the same
    process (choose K from 20 quiet runs: the 99th percentile ratio × 1.5, documented in the test). The
    absolute 25 ms stays as a **logged** number and as an assertion only when `PERF_STRICT=1`.
- **Fix the cause, not the symptom:** no raised timeouts, no retries of an assertion, no skipped checks, no
  `ifExists`-style softening, no change to what a check asserts (the double-tap check keeps "still inside,
  no world tap, no jump").

**Scope / files owned.** `scripts/e2e-glaze.mjs`, `scripts/e2e-menu.mjs` (instrumentation and the fix),
`scripts/lib/phone.mjs`, `scripts/lib/browser.mjs` (shared helpers: additive changes only, every other
suite that uses them must still pass), `client/src/player/input.ts` (`UsedTapGuard` only, if the product fix
is confirmed), `client/src/player/PlayerSystems.tsx` (the `usedTap` call sites only; QL merges first),
`client/src/build/BuildableOverlay.tsx` (counters only), `client/test/buildableOverlay.test.ts` (the timing
test only; the other tests in the file unchanged), `client/test/{jumpInput,tapTiming}.test.ts` (new cases
only), README (QA notes paragraph; `e2e:menu` row if the "logged, not asserted" wording is stale).

**Hard constraints.** No change to what any check asserts; no product behaviour change except the confirmed
`UsedTapGuard` window; the overlay's output (cells, classes) identical (the existing per-cell tests prove it).

**Acceptance.**
1. **N = 12** consecutive green runs of `e2e:glaze` and **N = 12** of `e2e:menu`, one suite at a time, on
   the shared 4-core machine with nothing else running a browser, with the logs kept in `e2e-results/ft/`.
   Plus 3 more consecutive green runs of each while a second, unrelated browser suite runs alongside
   (`e2e:jump`), to show the fix holds on a busy machine.
2. `buildableOverlay.test.ts` green **50 consecutive times** under load (`npm test -w client` while four
   `node -e "for(;;){}"` burners run), and still **failing** when `computeOverlay` is made 3× slower (a
   temporary local change that is not committed; report the result).
3. If `UsedTapGuard` changed: the new unit cases, `e2e:jump` check 5 and `e2e:menu` check 5 green, and a
   deliberate second tap on a different thing ≥ 41 px away within 600 ms still acts.

**Non-goals.** De-flaking any other suite (list others you see fail in the report); changing the 300 ms
jump double-tap window; speeding suites up.

**Regressions QA must watch.** `e2e:jump`, `e2e:menu`, `e2e:glaze`, `e2e:activities`, `e2e:combined`,
`e2e:phone` (all use `scripts/lib/*`).

---

### Brief JB — A jump button on phones (S, 1)

**What the player gets.** On a touch screen, a small round **jump** button sits just above where the round
action button appears. One tap hops you forward the way you face, exactly like Space: onto a crate, a
table, a counter. Double-tap still works. The button is not there in build mode, while seated, while a
panel or the player menu is open, or when the server has jumping switched off. Settings → Controls &
camera → **Jump button** (on by default) hides it.

**Rulings (JB).** (Owner Q4: yes, above the action button, shown by default on touch screens, a switch to
hide it.)
- 56 px round, centred on the action button's column, its bottom edge 12 px above the action button's top
  (the action button is 96 px at `right: 22px`, `bottom: 92 + 14 px`, plus safe-area insets). The slot is
  fixed whether or not the action button is showing, so the thumb learns one place. Label: an up-arrow icon
  with `aria-label="Jump"`; `data-testid="touch-jump"`.
- `onPointerDown` → `requestJump(null)` (the way you face); `preventDefault` + `stopPropagation`, as the
  action button does. No new message: the server's `C2S.jump` rules (rate limit, airborne, seated, landing)
  decide everything.
- Shown when `useTouchControlsVisible()` and `phase === 'playing'` and connected and `jumpEnabled()` and not
  building, not seated, no panel, no player menu, and `controls.showJumpButton !== false`.
- Setting: `controls.showJumpButton: boolean`, default `true`, in the persisted `controls` object (an old
  stored object without the field reads as on: `!== false`). The toggle shows in Settings on every device,
  with the hint "On touch screens".

**Scope / files owned.** `client/src/player/TouchControls.tsx`, `client/src/state/settingsStore.ts`,
`client/src/ui/panels/SettingsPanel.tsx` (`ControlsSection` only: one `Toggle`), new
`client/test/jumpButton.test.ts` (visibility rule as a pure function), new `scripts/e2e-jumpbutton.mjs`,
`package.json` + `scripts/e2e-all.mjs`, README (Controls table row; Settings line).

**Must not touch.** `input.ts`, `jumpState.ts` (read only), `PlayerSystems.tsx`, `Hud.tsx`.

**Hard constraints.** No new C2S message; no button on non-touch pages unless `showTouchControls: 'always'`;
no overlap at 390×844 and 844×390 with the joystick, action button, camera buttons, toasts, bottom nav, the
collapsed build strip (landscape) or the peek sheets.

**Acceptance.**
1. Unit: the visibility rule for every condition above; the default and the old-object read.
2. `npm run e2e:jumpbutton` (port 2715), twice, **five checks**:
   1. Pixel 7 portrait and landscape: `touch-jump` visible; `elementFromPoint` at its centre is the button;
      its rectangle intersects none of the controls listed above; desktop page: absent.
   2. Pixel 7 facing a staged crate within reach: one tap → the server's jump (`snapshot().jump`, the
      player's `anim` 'jump') and the landing on the crate top (server `y`); on open ground → a hop forward.
   3. Build mode, seated on a bench, the Settings panel open → no button; server `PLAYER_JUMP=0` (second
      server start) → no button.
   4. Settings → Jump button off → gone; reload → still off; on → back.
   5. Double-tap on the ground still jumps (taps log `jump:true`); zero console errors.

**Non-goals.** Jump stage 2; aiming the button's jump at a tapped point; desktop on-screen buttons.

**Regressions QA must watch.** `e2e:jump`, `e2e:phone`, `e2e:ui`, `e2e:festive-build` (phone palette layout).

---

### Brief RS — Resync after an automatic reconnect (S, 1)

**What the player gets.** If your phone's connection blips and the game reconnects you into the same
session, the "you have a letter" envelope, the "help build my home" invitations and helper list, and your
menu board's order counts are right again within a second, instead of staying stale until the next change.
An order note you missed during the blip is shown once (never twice).

**Rulings (RS).**
- **Reuse the existing request.** The client already sends `C2S.timeSync {t, resync: true}` from
  `connection.ts` `onReconnect`. The server's resync branch (`weather/timeSync.ts`, at most once per second
  per session) now also fires `WeatherService.onResync` listeners. No new message, no client send change.
  (The timeSync handler lives in the weather service only because it was built there; RS keeps it there.)
- `services.ts` registers one listener after `building.setSeasonal(...)`:
  `weather.onResync((ctx, sid) => { void letters.sendWaiting(ctx, sid); homes.helpers.sendState(ctx, sid); void building.resendMenuState(ctx, sid); })`
  (each wrapped so one failure does not stop the others; errors logged).
- `letters.sendWaiting(ctx, sid)`: the body of `onPlayerJoin` extracted (join calls it; same bytes on join).
- `building.resendMenuState(ctx, sid)`: for each menu piece owned by the session's profile (bounded by the
  menu cap), send today's `S2C.menuTally` (counts); if a note for that menu was sent to this profile within
  the last `CONFIG.network.reconnectGraceSeconds + 5` s, include that note again with its original `at`.
  Every note now carries `at` (first-send server ms; `menuNotes` keeps `{ orders, text, at }` of the last note
  sent). The client (`net/menu.ts`) keeps the last 20 `(pieceId, at)` pairs and drops a note it has already
  shown (no toast, no second entry in `notes`); a note without `at` (old server) is shown as today.
- Nothing is resent to anyone but the reconnected session; nothing new is stored.
- `buildSync` already restores pieces, the homes list (`S2C.homes` via `onSnapshotSent`) and the Workshop
  unlocks (first snapshot chunk): **unchanged**. RS writes this down in ARCHITECTURE.
- Inventory (documentation only): RS lists in ARCHITECTURE every other per-session state push
  (`ctx.send` that is not a reply) and whether a same-session resume restores it. Any it finds stale is
  reported, not fixed (out of scope).

**Scope / files owned.** `server/src/weather/{index,timeSync}.ts`, `server/src/letters/index.ts`
(`sendWaiting`), `server/src/building/index.ts` (`resendMenuState`, `menuNotes` keeping the last note, `at`
on notes — no other function), `server/src/services.ts` (one statement), `shared/src/protocol.ts`
(`MenuTallyPayload.note.at` only), `client/src/net/menu.ts` (dedupe), new `server/test/resync.test.ts`, new
`client/test/menuNoteDedupe.test.ts`, new `scripts/e2e-resync.mjs` (with its own copy of the TCP proxy
helper from `e2e-weather.mjs`; do not edit that suite), `package.json` + `scripts/e2e-all.mjs`, ARCHITECTURE
("Reconnection" paragraph + the inventory table), README ("Not verified" line).

**Must not touch.** `client/src/net/connection.ts`, `server/src/rooms/*`, `homes/*` (`helpers.sendState`
is already public), the weather payload.

**Hard constraints (each with a test).**
1. A resync request sends `lettersWaiting`, `homeHelpers` and the owner's menu tallies to **that session
   only**, at most once per second, and only for a joined player.
2. A note is never shown twice; a note missed in the drop window is shown once.
3. Join behaviour unchanged: the same messages, in the same order, on a fresh join (existing server tests
   that count messages per join pass unedited).

**Acceptance.**
1. `server/test/resync.test.ts` (fake ctx, `server/test/helpers.ts` style): the three sends on resync; the
   1 s limit; non-joined and malformed requests ignored; a note sent 3 s before the resync is included with
   its `at`, one sent 60 s before is not; other sessions get nothing.
2. `client/test/menuNoteDedupe.test.ts`.
3. `npm run e2e:resync` (port 2714, proxy 2724), twice, **four checks**:
   1. A (desktop, through the proxy) and B (Pixel 7, direct); the proxy is cut; while A is reconnecting, B
      invites A to help with B's home (staged as `e2e:helpers` stages homes); the proxy returns; A resumes the
      same session (`net.stats.autoReconnects` +1, `rejoins` unchanged) and `snapshot().helpers.invites` lists
      B within 3 s.
   2. Same cut; a letter for A is posted (by B at the Post House desk, or by a protocol client with B's token
      as other suites stage); after resume `snapshot().letters.waiting` is 1 within 3 s.
   3. A owns a menu; cut; B orders twice; after resume A's tally reads ×2 and A got exactly one order note.
   4. Weather is still resent on resume (as in `e2e:weather` check 6); zero console errors.
   If a check cannot be staged honestly in a browser, replace it with a server-integration test over a real
   Colyseus room (the `server/test/menuOrder-live.test.ts` pattern) and say so in the report.

**Non-goals.** Fresh (new-session) rejoins (already a full join); notices other than the order note; any
change to reconnection timing.

**Regressions QA must watch.** `e2e:weather` (check 6), `e2e:letters`/`e2e:posthouse`, `e2e:helpers`,
`e2e:helpers2`, `e2e:menu`, `server-integration`, `e2e-player`.

---

### Brief MO — Moderate from inside the game (M, 3)

**What the player (the owner) gets.** Playing on a phone with their registered account, the owner taps
someone and their player card has a **Moderator** row: *Mute 1 h* (or 24 h), *Remove from the island*,
*Stop building* (24 h / 7 days), *Ban* (24 h / 7 days / for good, a reason required), *Remove their
pieces*. On someone else's piece, the remove tool shows **Remove (moderator)**. Settings has a
**Moderation** section with open **Reports** (newest first, with the evidence already stored) and a
*Close* button on each, and **Active sanctions** with *Lift*. Settings → You shows **Your island id** with a
Copy button, so the owner can run `fly secrets set MODERATOR_PROFILES=<id>`. No token is ever typed on the
phone.

**Rulings (MO).** (Owner Q1: only the owner's own registered account, via `MODERATOR_PROFILES`.)
- **Checked per action on the server, from the session.** `isModerator(ctx.getProfile(sid))`: the session's
  stored profile id is in the env list **and** that profile's `kind === 'registered'`. Never a client flag,
  never cached across actions. `S2C.modStatus` only shows UI.
- **`ADMIN_TOKEN` never reaches a browser.** MO adds no client code that knows of it; the moderator path
  uses the player's normal session only.
- Actions reuse the existing, tested code: `moderation.sanction` (with `createdBy: 'mod:<profileId>'`),
  `moderation.revokeSanction`, `ctx.kick` over `roomRegistry` (the admin kick's loop), `building.adminRemove`
  / `adminRemoveProfile` (cascade, owner notices, stand-ups unchanged), `activities.adminRemoveNote`
  (notices, guest-book entries and, after GA, gatherings), `persistence.reports.list`. Report closing:
  `UPDATE reports SET status = 'closed', details = details || $note WHERE id = $id` through
  `persistence.sql.write`, in `server/src/moderation/moderators.ts` (note text: `" [closed by moderator <name>
  <ISO time>: <note>]"`, note sanitized, ≤ 200 chars).
- **Limits:** a moderator cannot target themselves or another listed moderator; sanctions only with the
  durations in `MOD_DURATIONS`; a ban and a build ban need a reason of 3-200 chars after sanitizing;
  `removePieces` asks for confirmation with the count on the client and the server refuses a profile with
  more than 2,000 pieces (report `failed`, use the REST route). Rate limit `mod` per profile; `listReports`
  returns at most the 50 newest **open** reports and the active sanctions (names resolved server-side).
- **Private data:** reports and sanctions go only to the requesting moderator session (`ctx.send`, never
  broadcast), are not cached by the server per session, and the client drops them on `'joined'` and when the
  Moderation section closes. The snapshot exposes counts only.
- **Audit:** every moderator action, refused ones included, writes one server log line
  (`[mod] <moderatorId> <action> <target> ok|<reason>`) and one entry in a `world_kv` ring
  (`mod:audit:<n>`, 20 buckets × 50 entries = the last 1,000; entry `{ at, moderatorId, action, target, ok,
  reason?, detail? }`, no evidence text). Never a world event (nothing reaches World Memory or the Gazette).
- `GET /api/admin/moderators` (ADMIN_TOKEN, as every admin route): `{ moderators: [{ profileId, name, kind,
  valid }], audit: [...newest 200] }`.
- Boot: one warning line per listed id that is missing or a guest ("ignored"); one info line with the count
  of valid moderators. Changing the list = `fly secrets set` (restarts the server): documented in README
  "Moderation and admin" and `docs/DEPLOY.md`.
- Client: the card's row and the remove-tool button appear only when `useModStore.moderator`; every action
  asks for confirmation (two taps; a ban shows the reason field first). Results and refusals as a toast.
  "Your island id" shows for every player (it is their own profile id; it is not a secret).

**Scope / files owned.** New: `shared/src/modTools.ts`, `server/src/moderation/moderators.ts`,
`client/src/net/moderation.ts`, `server/test/moderators.test.ts`, `client/test/modStore.test.ts`,
`scripts/e2e-moderate.mjs`. Edits: `shared/src/protocol.ts` (4.1 MO lines), `shared/src/index.ts` (one line),
`shared/src/config.ts` (`rateLimits.mod`), `server/src/env.ts` (`moderatorProfiles`), `server/src/services.ts`
(create + field + hooks entry), `server/src/http/admin.ts` (one route appended), `client/src/net/index.ts`
(one import), `client/src/ui/panels/PlayerCard.tsx` (the Moderator row, new `view` states for its confirms;
nothing else), `client/src/ui/panels/SettingsPanel.tsx` (`AccountSection`: the island id row; new
`ModerationSection` function and one mount line in `SettingsPanel()` after `PrivacySection`),
`client/src/build/BuildUi.tsx` (`SelectedCard`: the moderator button only), `.env.example`, README
(env row, "Moderation and admin" rewrite of the last sentence and a moderator subsection), `docs/DEPLOY.md`
(how to become a moderator), ARCHITECTURE (one paragraph).

**Must not touch.** `server/src/moderation/index.ts` (use its public API), `server/src/building/index.ts`,
`server/src/activities/*`, `server/src/rooms/*`, `server/src/persistence/*`, `Hud.tsx`, `uiStore.ts`.

**Hard constraints (each with a test).**
1. A non-moderator's `C2S.mod` (every action, forged in a protocol client) is refused `not_moderator` and
   changes nothing (sanctions, pieces, notes, reports unchanged; audit records the refusal).
2. A listed **guest** profile is not a moderator; a listed registered profile whose session is a guest
   session of another profile is not either (the check is the session's own profile).
3. No self-targeting, no moderator-on-moderator.
4. Reports/sanctions never reach a non-moderator session (server test inspects every send of a room).
5. Every action is audited (log + ring), success or refusal.
6. `ADMIN_TOKEN`'s value appears in no client bundle file and in no response to a non-admin request
   (suite greps the built `client/dist` and the recorded responses).

**Acceptance.**
1. `server/test/moderators.test.ts`: env parsing (spaces, empty items, duplicates, guests, missing ids);
   every action ok and refused per rule; durations; reason rules; `removePieces` cap; report closing (status
   and details); audit ring wrap-around at 1,000; `GET /api/admin/moderators` 404 without ADMIN_TOKEN
   configured, 401 with a wrong token, 200 with it; rate limit.
2. `client/test/modStore.test.ts`: reset on `'joined'`, drop on section close, confirmation state machine.
3. `npm run e2e:moderate` (port 2709; the suite registers A's account through the REST API, then restarts the
   server with `MODERATOR_PROFILES=<A's id>,<guest C's id>` and `ADMIN_TOKEN`), twice, **five checks**:
   1. A (desktop, registered, listed) sees the Moderator row on B's card; C (listed but a guest) and B (Pixel 7)
      do not; B's forged `mod` actions are refused and change nothing.
   2. A mutes B for 1 h → B's chat is refused with the mute text; A lifts it from Settings → Moderation → B
      chats again.
   3. B places a sign; A, with the remove tool, "Remove (moderator)" → gone for both; B got the owner notice;
      the audit (admin GET) has the entry.
   4. B reports C with chat evidence; A (on a **Pixel 7** page this time, re-logged in) opens Settings →
      Moderation, sees the report and its evidence, closes it → the admin reports route shows `status:
      'closed'` with the note.
   5. A kicks B → B sees the kicked screen and can rejoin; A bans B 24 h with a reason → B is disconnected and
      the rejoin is refused; the bundle/response grep for the token is clean; zero console errors.

**Non-goals.** Moderators managed in-game (the list is env only); moderator chat or broadcast; IP bans;
editing someone's text; a web admin page; moderation of letters' contents beyond the existing report.

**Regressions QA must watch.** `e2e:ui` (Settings), `e2e:build` (remove/report card), `e2e:helpers`,
`e2e:posthouse` (cards), `server-integration`, the admin REST routes (`curl` probes in section 7).

---

### Brief PR — Phone readings (opt-in performance reports) (S-M, 2)

**What the player gets.** In Settings → Display, next to the Performance line, **Send this reading**. It
opens a short preview listing exactly what will be sent, with the real values, a separate unticked box
"Include my graphics chip name (…)", and Send / Cancel. On a phone, after about five minutes of play, one
quiet note asks once: "Help make Elsewhere smoother on phones like yours? Send one reading." with **Show
me** (opens the same preview) and **No thanks**. Either answer means it never asks again in this browser.

**Rulings (PR).** (Owner Q2: yes; opt-in, asked at most once, anonymous, stored only on the game's own
disk; the chip name a separate tick box shown before sending.)
- **Fields sent (exactly `PerfReadingPayload`, section 4.2):** frames per second, typical and slow frame
  time, frames measured, draw calls, triangles, graphics mode and why (auto/chosen/stepped-down), quality
  (Low/Medium/High), pixel ratio used and the device's, drawing size in device pixels, screen size in CSS
  pixels rounded to 10, phone or desktop, browser family and major version (parsed from the user agent on the
  device; the user-agent string itself is never sent), WebGL 1 or 2, MSAA on/off, shadow map size, and the
  graphics chip name **only if ticked**. Values come from `frameReadout()` (`perf.ts`), `useGfxTier` and
  `diagnosticsOf('world')` (`gfxDiagnostics.ts`); PR reads, never duplicates, those collectors.
- **What the server adds:** the hour it arrived (rounded down to the hour) and the game version. **It never
  stores** a profile id, session, account name, IP address, user agent or exact time. The per-profile daily
  cap (3 per profile per UTC day) is counted **in memory only** and forgotten at restart; the readings
  themselves carry nothing that links them to a player.
- **Consent text (exact):**
  - Preview title: "Send one performance reading?"
  - Body: "This helps make Elsewhere run better on devices like yours. It sends the numbers below once,
    with nothing that says who you are. It is kept on the game's own server for up to 90 days and read only
    by the people who run Elsewhere. Nothing is sent to anyone else."
  - Then the field list with values, then the tick box: "Include my graphics chip name (<value>)" —
    unticked by default; when the browser gives no name the box is hidden.
  - Buttons: "Send" / "Cancel". After sending: "Thank you — reading sent."
  - Prompt (phones only): "Help make Elsewhere smoother on phones like yours? Send one reading." —
    "Show me" / "No thanks".
- **Prompt rule:** tier `phone` or `safe` or `isPhone`; ≥ 5 minutes of play in this page (`phase ===
  'playing'`, visible tab) and ≥ 300 frames measured; the localStorage key `elsewhere.perfPrompt.v1` is
  absent; not while building or with a panel open; through `promptSlot` (4.6) at the lowest priority. The
  key is written when the prompt is **shown** (so a crash or reload cannot make it ask twice). Storage
  failures: never prompt. Headless suites can shorten the 5 minutes only with the existing test profile flag
  (`?gfx=test`) plus `?perfPromptMs=<ms>`; production players never see that path.
- **Storage:** `world_kv` ring `perf:readings:<n>`, 20 buckets × 100 = the last 2,000 readings; head index in
  `perf:readings:head`; entries older than **90 days** dropped on every write and read. Global cap 300 new
  readings per UTC day (memory). No migration.
- **Endpoint:** `POST /api/perf-reading`: session required (401 without), `rest` limit, body ≤ 2 KB
  (`PERF_READING_MAX_BYTES`; 413 above), `cleanPerfReading` (unknown keys dropped, numbers clamped to sane
  ranges, enums checked, `gpu` stripped of control characters, ≤ 120 chars; invalid → 400), the daily caps
  (429 with `Retry-After` to the next UTC day). Answers `{ ok: true }` only.
- **Owner's read:** `GET /api/admin/perf?since=<ms>&limit=<n ≤ 2000>` (ADMIN_TOKEN): `{ readings, summary }`,
  `summary` = count and median fps / p95 ms / calls by `device × tier × browser`. `DELETE /api/admin/perf`
  wipes every reading. Never shown in any client.
- **What browsers give** (to state in README, as facts verified only where marked): Chrome/Android gives
  the chip name through `WEBGL_debug_renderer_info` (seen in emulation, never on the owner's Pixel); Firefox
  returns a generalized renderer string; Safari/WebKit reports a generic "Apple GPU" and coarse timers —
  **not verified, no WebKit device was available**. The builder writes what was observed and marks the rest
  unverified; frame times are `performance.now()` deltas wherever they come from.

**Scope / files owned.** New: `shared/src/perfReading.ts`, `client/src/ui/perfReport.ts`,
`client/src/ui/promptSlot.ts` (verbatim 4.6), `client/src/ui/PerfPrompt.tsx` (the prompt toast and the
preview), `server/src/http/perfReadings.ts` (store, caps, ring, summary), `shared/test/perfReading.test.ts`,
`client/test/perfReport.test.ts`, `server/test/perfReadings.test.ts`, `scripts/e2e-readings.mjs`. Edits:
`shared/src/protocol.ts` (two API lines), `shared/src/index.ts` (one line), `server/src/env.ts`
(`perfReadings` block), `server/src/http/api.ts` (one route appended), `server/src/http/admin.ts` (two routes
appended), `client/src/ui/panels/SettingsPanel.tsx` (`PerformanceLine` only: the button), `client/src/ui/Hud.tsx`
(one `<PerfPrompt />` line in `Toasts()` after `<GfxNotice />`), `.env.example`, README (a "Phone readings"
subsection under Graphics modes: fields, consent text, retention, the admin routes with curl examples, what
is not verified; the "nothing is sent anywhere" sentence updated to "nothing is sent unless you choose
Send this reading"), ARCHITECTURE (one paragraph), `docs/DEPLOY.md` (reading the readings).

**Must not touch.** `perf.ts`, `gfxTier.ts`, `gfxDiagnostics.ts`, `GameCanvas.tsx` (read only).

**Hard constraints (each with a test).**
1. Nothing is sent without an explicit Send; the chip name only when ticked.
2. A stored reading contains only the fields of `PerfReadingPayload` plus `hour` and `version` (server test
   scans stored JSON for the profile id, session token, IP and user-agent strings).
3. The prompt shows at most once per browser and never on desktop.
4. No request leaves for any origin other than the game's own (suite records every request).
5. Caps, size and validation as ruled.

**Acceptance.**
1. Unit: `cleanPerfReading` (good, missing, extra, oversized, wrong types, NaN/Infinity, clamps); `browserOf`
   on a table of real user-agent strings (Chrome Android, Samsung Internet, Firefox, Safari iOS, Edge);
   the prompt rule (time, frames, phone, key present, storage throws); the ring (wrap, 90-day expiry, global
   cap, per-profile cap reset at UTC midnight and at restart); the summary medians.
2. `npm run e2e:readings` (port 2710, `ADMIN_TOKEN` set), twice, **five checks**:
   1. Desktop: Settings → Send this reading → the preview lists every field with values and the consent text
      verbatim; Send with the box unticked → the admin GET shows one reading without `gpu`.
   2. Pixel 7 (`?gfx=test&perfPromptMs=20000`): the prompt shows once; Show me → tick the box → Send → the
      admin GET shows `gpu`; reload and play 30 s more → no prompt.
   3. A fourth reading from the same profile today → refused with the daily message; a forged oversized body
      → 413, a malformed body → 400, no session → 401; nothing stored for any of them.
   4. Admin GET without the token → 401 (404 when ADMIN_TOKEN unset, second server start), with it → the
      summary; stored JSON has no profile id, session, IP or UA; DELETE wipes.
   5. Every request both pages made went to the game's own origin; zero console errors.

**Non-goals.** Automatic or repeated reporting; any collection without Send; dashboards in the client;
acting on the readings (adaptive quality, phone default, rain stay parked until there is data).

**Regressions QA must watch.** `e2e:ui` (Settings), `e2e:blank` (tier and diagnostics untouched), `e2e:phone`.

---

### Brief GA — Gatherings: "I'll come" (M, 3.5)

**What the player gets.** In the Gazette, a third tab **What's on** lists the gatherings people have
planned: a short title ("Piano night"), a place (Town Square, Café, Town Hall, Workshop, Waterfront, Cove
Meadow, or someone's home if they have it on the map) and a time in the next seven days, **shown in your
own time** and labelled as such. Anyone may tap **I'll come** (and take it back); the count is real. When a
gathering starts, everyone who said they'd come and is online gets one note: "Piano night is starting at
the Café — Show me" (opens the map, which marks the place for the hour). Afterwards, if at least two people
were really there, the Gazette says "N people gathered at the Café". Anyone whose island profile is at least
30 minutes old may post one gathering at a time, guests included.

**Rulings (GA).** (Owner Q3: profile ≥ 30 minutes old may post, guests included; anyone may say "I'll come".)
- **Storage, no migration:** a gathering is an `activity_notes` row on board `'gatherings'`: `text` = the
  server's own JSON re-encoding `{ title, place, homeOwnerId?, startsAt }`, `expires_at = endsAt`,
  `profile_id` = poster, `author_name` = poster's display name. RSVPs: one `world_kv` row
  `gathering:going:<id>` = `{ ids: string[] }` (≤ `maxGoing`), deleted when the gathering ends or is removed.
  Attendance: in memory during the hour, then one `world_kv` row `gathering:held:<id>` = `{ count }`. Admin
  `GET/DELETE /api/admin/notes?board=gatherings` list and remove them as for notices.
- **Real time.** `startsAt` is a UTC epoch chosen on the client from local date/time pickers; the server
  re-validates: `lead ≤ startsAt − now ≤ horizon`, rounded to `stepMinutes`. The panel shows "your time" next
  to every time and never uses the 48-minute world clock.
- **Posting rules (server):** `GATHERINGS_ENABLED`; profile age ≥ `GATHERING_MIN_PROFILE_AGE_MINUTES`
  (from the profile's `createdAt`, the Workshop rule); not chat-muted, not banned or build-banned; title
  `sanitizeText` → non-empty → ≤ 48 chars → `filterText` (masked words stay masked; a title that is only
  masks is refused `title`); place in `GATHERING_PLACES`; `'home'` only for the poster's own home **if it is
  pinned on the map** (homes service); one upcoming-or-live gathering per profile; ≤ 30 upcoming in the
  world; rate limit `gathering`.
- **Visibility:** a gathering is hidden from anyone in a block relation with its poster, both ways; such a
  person cannot RSVP (`blocked`, as `not_found` to avoid leaking). A `'home'` gathering whose home is no
  longer pinned or no longer exists is cancelled (removed; the poster gets a notice). Lists show counts;
  only the poster sees the names of those coming.
- **Start note:** at `startsAt` (checked on the room tick, process-wide, each gathering once), each online
  profile in its going list that is not blocked with the poster gets `S2C.gatheringStarting` once (all
  their rooms). Client: a custom toast through `promptSlot` priority 0, deferred while the helper invite or
  letter toast shows, "Show me" opens the map. No browser notification, no push, no email.
- **Attendance:** every `attendanceTickMs` during the hour, the distinct **profile ids** of players whose
  server `location` is the place (or who stand inside the home's room rectangle for `'home'`), across all
  rooms. At the end: if `count ≥ minAttendance` (2), `memory.record({ kind: 'gathering_held', actors: [],
  locationId, data: { count }, significance: 2 })` and the Gazette gets "N people gathered at <place>"
  (place name only, never the title or names). Fewer than 2: nothing is recorded or announced. The count is
  never shown before the end and never invented.
- **Removal and reports:** the poster can cancel. Report = `{ action: 'report', id, reason }`: the server
  files a normal report against the poster with server-built details (`Gathering <id>: "<stored title>" at
  <place>, <ISO start>`), the `report` rate limit. Admin removal through the notes route; after MO merges, a
  moderator sees **Remove (moderator)** on a gathering, which sends MO's `removeNote`. GA refreshes its list
  from the repository every `refreshMs` (30 s) and pushes `S2C.gatherings` to every room when it changed, so
  an admin or moderator removal reaches everyone within 30 s; its own posts/RSVPs/cancels push at once.
- **Map:** during the hour, a marker on the place (the home pin for `'home'`), reusing MapPanel's label
  collision handling; ≤ 5 live markers.
- **World Memory:** `'gathering_held'` appended to `WorldEventKind`; one line in `client/src/ui/lib/format.ts`.

**Scope / files owned.** New: `shared/src/gatherings.ts`, `server/src/gatherings/index.ts`,
`client/src/net/gatherings.ts`, `client/src/ui/panels/GatheringsPanel.tsx` (the What's on tab body),
`client/src/ui/GatheringToast.tsx`, `shared/test/gatherings.test.ts`, `server/test/gatherings.test.ts`,
`client/test/gatheringsUi.test.ts`, `scripts/e2e-gatherings.mjs`. Edits: `shared/src/protocol.ts` (4.1 GA
lines), `shared/src/index.ts` (one line), `shared/src/config.ts` (`rateLimits.gathering`, `gatherings` block),
`shared/src/memory.ts` (one kind appended), `server/src/env.ts` (`gatherings` block), `server/src/services.ts`
(create + field + hooks entry), `server/src/gazette/{templates,index}.ts` (one template, one selection line),
`client/src/net/index.ts` (one import), `client/src/ui/panels/GazettePanel.tsx` (the tab),
`client/src/ui/panels/MapPanel.tsx` (the marker), `client/src/ui/lib/format.ts` (one case),
`client/src/ui/Hud.tsx` (one `<GatheringToast />` line in `Toasts()`), `.env.example`, README ("Gatherings"
section, env rows), ARCHITECTURE (one section).

**Must not touch.** `server/src/activities/*` (use `createActivityRepository` and `activities.adminRemoveNote`
as they are), `server/src/rooms/*`, `server/src/homes/*` (read its public API), `server/src/collective/*`.

**Hard constraints (each with a test).**
1. No gathering, RSVP or attendance is ever created by the server on its own; attendance counts only real
   profiles present.
2. The posting rules and visibility rules above, whatever the client sends.
3. Every time is validated on the server; the client's time is a proposal.
4. Nothing in the Gazette or World Memory contains a title or a name.
5. One gathering per profile; caps.

**Acceptance.**
1. `shared/test/gatherings.test.ts`: `validateGathering` window edges (lead, horizon, step), title rules, places.
2. `server/test/gatherings.test.ts` (fake ctx + fake clock): post/rsvp/unrsvp/cancel/list/report, every
   refusal (age 29:59 vs 30:00, muted, banned, build-banned, masked-only title, home not pinned, second
   gathering, world cap, going cap), blocks both ways, the start note once to online goers only, attendance
   (distinct profiles, two tabs of one profile count once, 1 person → nothing recorded, 2 → `gathering_held`),
   admin removal picked up by the refresh, the unpinned-home cancel, persistence across a service restart.
3. `npm run e2e:gatherings` (port 2711; server `GATHERING_MIN_PROFILE_AGE_MINUTES=0 GATHERING_LEAD_MINUTES=1
   GATHERING_DURATION_MINUTES=2 ADMIN_TOKEN=…`), twice, **five checks**:
   1. A (desktop) posts "Piano night" at the Café ~2 min ahead from What's on; B (Pixel 7) sees it with the
      start in B's local time and "your time"; B taps I'll come → the count is 1 on both; A sees B's name; B
      takes it back and does it again.
   2. C (desktop) blocks A: C does not see it; C's forged RSVP is refused; A's second post is refused
      `one_each`.
   3. At the start, B gets the note; Show me opens the map with the Café marked.
   4. A and B walk into the Café during the 2 minutes; after the end, an admin Gazette compile has "2 people
      gathered at the Café" and no title; with only A present in a second gathering, nothing is recorded.
   5. A title with a word from the filter list shows masked on B; B's report (server-built details with the
      stored title) is in the admin reports; admin DELETE of a third gathering removes it from both within
      35 s; zero console errors.
4. Screenshots `docs/screenshots/gatherings/`: What's on on desktop and phone, the posting form on phone,
   the start note and the map marker on phone.

**Non-goals.** Recurring gatherings; invitations to named people; reminders before the start; chat
channels; anything outside the game (calendar files, links, push, email); world-clock times.

**Regressions QA must watch.** `e2e:ui` (Gazette), `e2e:acceptance` (Gazette/World Memory), `e2e:homes`
(pins), `e2e:posthouse` (toast stack), `server-integration`, the Gazette compile (`server/test/gazette*`).

---

### Brief AR — A warmer arrival on phones (S-M, 2)

**What the player gets.** A newcomer on a phone sees a better first hint — *Tap the ground to walk*,
*Tap a thing or a person to use it*, *Double-tap or tap ⤒ to jump* (the ⤒ part only while the jump button
shows), *Pinch to zoom* — and under it a small card **On the island today**, built only from real
numbers: "12 visitors in the last day · 2 here now", "Next gathering: Piano night, Café, 20:00 your
time", the latest Gazette headline, "The fountain is waiting for at least 3 more people". On a quiet day it
says "Quiet today. You might be the first." Later, the first time a guest places a piece, makes a home or
sends a letter, one gentle note offers "Keep your place: make an account (your character and builds come
with you)", once.

**Rulings (AR).**
- **Real data only.** `GET /api/today` (session required, `rest` limit) returns `TodayResponse` (4.2):
  `visitors24h` = `SELECT COUNT(*) FROM profiles WHERE last_seen_at >= now − 24 h` (through
  `persistence.sql.query`, in `server/src/memory/today.ts`; profiles only — keepers are not profiles; one
  person with three guest tabs counts three, which is why the card says "visitors", not "people you might
  meet"); `onlineNow` = the room client sum (as `/api/health`); `latestGazette` from
  `persistence.gazette.latest()`; `fountainNeeds` = the next fountain stage's distinct count minus
  the fountain project's current distinct count from the collective service's public state (null at the last stage; the line is shown only when > 0, and says "at least"
  because stages also need contributions); `nextGathering` = `services().gatherings?.nextFor(viewerId)` once
  GA has merged (respects blocks), otherwise null. The aggregate part is cached 60 s; `nextGathering` is per
  request. **No names, ids or positions** in the response; the only player text is the gathering title,
  already public in What's on.
- "Quiet today. You might be the first." when `visitors24h ≤ 1` and `onlineNow ≤ 1` and there is no next
  gathering; never a made-up number.
- **Placement:** the card lives in the hint's slot, shows only while the hint shows (first visit in this
  browser, from 1.6 s), and goes with the hint (first walk, its close button, or 16 s). Checked with
  `elementFromPoint` against the joystick, the action and jump buttons, the camera buttons and the toasts at
  390×844 and 844×390. Desktop gets the same card under the desktop hint.
- **Keep your place:** guests only (`profile.kind !== 'registered'`), the first of: a placed piece (build
  result ok), a home made (home result ok), a letter sent (letter result ok); once per browser
  (`useUiPrefs` `keepPlaceShown`); through `promptSlot` priority 1; "Make an account" opens Settings → You,
  scrolled to the existing Create account control; "Not now" closes it for good. It never blocks play.

**Scope / files owned.** New: `shared/src/today.ts`, `server/src/memory/today.ts`, `client/src/ui/TodayCard.tsx`,
`client/src/ui/keepPlace.ts`, `client/src/ui/KeepPlaceToast.tsx`, `server/test/today.test.ts`,
`client/test/arrival.test.ts`, `scripts/e2e-arrival.mjs`. Edits: `shared/src/protocol.ts` (`API.today`),
`shared/src/index.ts` (one line), `server/src/http/api.ts` (one route appended), `client/src/net/rest.ts`
(one method `today()`), `client/src/ui/Hud.tsx` (`ControlsHint` text and the card mount inside it; one
`<KeepPlaceToast />` line in `Toasts()`), `client/src/ui/localState.ts` (`keepPlaceShown`). Not `SettingsPanel.tsx`: the Settings scroll target is the
existing `data-testid="create-account"` button (`SettingsPanel.tsx` l.316). README (Controls hint text, an "Arriving" paragraph), ARCHITECTURE (one paragraph).

**Must not touch.** `Onboarding.tsx` (QL), `SettingsPanel.tsx`, `TouchControls.tsx`, the Gazette/collective
services (read their public API only).

**Dependency.** Starts now; codes `nextGathering` as null; **merges after GA**, then wires
`services().gatherings.nextFor` and GA's `GatheringPlace` type, and runs check 3's gathering half.

**Hard constraints (each with a test).**
1. Every number on the card equals the server's real value at request time (± the 60 s cache).
2. The response has exactly the `TodayResponse` keys; no ids or names (server test).
3. No card or note over a control (geometry checks).
4. The keep-place note shows at most once and never to an account.

**Acceptance.**
1. `server/test/today.test.ts`: counts with seeded profiles at 23:59 and 24:01 ago, online sum, fountain
   needs at each stage, the cache, 401 without a session, block-respecting next gathering (after GA).
2. `client/test/arrival.test.ts`: hint text per device, card lines from fixtures (incl. quiet day), the
   keep-place rule.
3. `npm run e2e:arrival` (port 2712), twice, **five checks**:
   1. Pixel 7 new guest: the four hint lines exactly; the card's visitors and online numbers equal the
      server's (admin players route and a count made in the test from a protocol query of the same day).
   2. Card and hint geometry clear of every control in portrait and landscape; gone after the first walk.
   3. Fresh server: "Quiet today. You might be the first."; after a gathering is posted by another page (GA
      merged): the next-gathering line in local time.
   4. The guest places a first piece → the keep-place note once; Make an account opens Settings at Create
      account; a registered page never sees it.
   5. `/api/today` without a session → 401; the JSON keys are exactly the five; zero console errors.

**Non-goals.** Tutorials, quests or a step-by-step guide; push or email; a returning-visitor card;
retention tracking; any change to onboarding screens.

**Regressions QA must watch.** `e2e:phone` (HUD layout), `e2e:ui`, `e2e:acceptance`, `e2e:blank` (first
frame on phones unchanged: the card is DOM only and loads after the world).

---

## 6. Shared files (re-derived for `b9debe0`)

| File | Briefs (merge order) | Regions / rule |
|---|---|---|
| `client/src/player/PlayerSystems.tsx` | QL, FT | QL: roof branch in `tap()` + one debug query; FT: `usedTap` calls only. QL first. |
| `client/src/player/input.ts` | FT | `UsedTapGuard` only. |
| `client/src/player/picking.ts`, `navigation.ts`, `LocalPlayer.tsx` | QL | |
| `client/src/player/TouchControls.tsx` | JB | |
| `client/src/characters/CharacterPreview.tsx`, `client/src/game/{gfxTier,GameCanvas}.ts(x)` | QL | `gfxTier.ts`: the phone `previewCanvasInWorld` value only. PR reads `gfxTier`/`gfxDiagnostics`. |
| `client/src/ui/{Onboarding,CustomizationScreen}.tsx`, `ui/panels/CustomizePanel.tsx` | QL | |
| `client/src/ui/panels/PlayerCard.tsx` | MO | (QL no longer edits it.) |
| `client/src/ui/panels/SettingsPanel.tsx` | JB, MO, PR | JB `ControlsSection`; MO `AccountSection` + new `ModerationSection` + one mount line; PR `PerformanceLine`. Different functions. |
| `client/src/state/settingsStore.ts` | JB | |
| `client/src/ui/Hud.tsx` | PR, GA, AR | PR `<PerfPrompt />`, GA `<GatheringToast />`, AR `<KeepPlaceToast />`: one line each in `Toasts()` after `<GfxNotice />`, keep every line; AR also `ControlsHint` (sole owner). |
| `client/src/ui/promptSlot.ts` (new) | PR (creates), GA, AR (use) | 4.6 verbatim. |
| `client/src/ui/localState.ts` | AR | |
| `client/src/ui/panels/{GazettePanel,MapPanel}.tsx`, `ui/lib/format.ts` | GA | |
| `client/src/build/BuildUi.tsx` | MO | `SelectedCard` only. |
| `client/src/build/BuildableOverlay.tsx` | FT | counters only. |
| `client/src/net/index.ts` | MO, GA | one import line each. |
| `client/src/net/menu.ts` | RS | |
| `client/src/net/rest.ts` | AR | one method. |
| `shared/src/protocol.ts` | RS, MO, PR, GA, AR | 4.1: names appended at the end of `C2S`/`S2C`/`S2CPayloads`/`API` in merge order; RS edits `MenuTallyPayload` only. Keep every line. |
| `shared/src/config.ts` | MO, GA | `rateLimits` one line each after `jump`; GA's `gatherings` block after `weather`. |
| `shared/src/index.ts` | MO, PR, GA, AR | one `export *` line each, appended. |
| `shared/src/memory.ts` | GA | one kind. |
| `server/src/services.ts` | RS, MO, GA | 4.8 regions; `hooks` keeps every element in the stated order. |
| `server/src/env.ts`, `.env.example`, README env table | MO, PR, GA | own block / rows each. |
| `server/src/http/api.ts` | PR, AR | one route each, appended at the end of `createApiRouter` in merge order. |
| `server/src/http/admin.ts` | MO, PR | appended routes. |
| `server/src/weather/*`, `server/src/letters/index.ts`, `server/src/building/index.ts` | RS | `building/index.ts`: menu notes and the new `resendMenuState` only. |
| `server/src/gazette/{templates,index}.ts` | GA | |
| `scripts/lib/*`, `scripts/e2e-{glaze,menu}.mjs`, `client/test/buildableOverlay.test.ts` | FT | |
| `package.json`, `scripts/e2e-all.mjs` | QL, JB, RS, MO, PR, GA, AR | one line each, after `festive-build`, in port order; keep every line. |
| `README.md`, `docs/ARCHITECTURE.md`, `docs/DEPLOY.md` | all | own sections / rows / paragraphs only. |

No two briefs edit the same function, apart from `Toasts()` in `Hud.tsx` (one line each) and the
`hooks` array in `services.ts` (one element each).

---

## 7. QA plan for the combined tree

1. **Gate per merge** (orchestrator): typecheck, `npm test`, the merging brief's suite twice, the suites in
   its "Regressions QA must watch", `perf:baseline` default against the committed reference.
2. **After all eight (combined run):**
   - `e2e:all` (weather/festive off by the harness), then `e2e:all` once more with `E2E_WEATHER=on
     WEATHER_FORCE=snow:0.8 WEATHER_FORCE_COVER=0.6 FESTIVE_FORCE=on` (as in 08w).
   - FT's stability bar on the combined tree: `e2e:menu` and `e2e:glaze` 5 consecutive green runs each.
   - `server-integration`, `smoke-two-clients`, `e2e-player`, `e2e-ui` (with `--with-ui`), the load test
     (`load-clients`: 0 corrections; gatherings' attendance tick and MO's hooks must not show in the
     event-loop p99).
   - `perf:baseline --tier phone|safe`: no new programs, no draw-call change in the default views (the jump
     button, today card and toasts are DOM).
   - Movement fixtures and `worldDataHash` unchanged unless QL item 3 took the ruled collider path
     (`git diff b9debe0 -- shared/src/world shared/test/fixtures server/test/fixtures`).
3. **Abuse probes (scripted with protocol clients and `curl`; record each result):**
   - **MO:** every `C2S.mod` action from a guest, from a registered non-moderator, from a listed guest id,
     with a stale session after the moderator logged out, with junk payloads (arrays, huge strings, unknown
     actions, negative/odd minutes): all refused, nothing changed, each audited. Moderator vs moderator,
     moderator vs self: refused. A burst of 30 actions: rate-limited after the bucket. `ADMIN_TOKEN` value
     grepped across `client/dist`, every HTTP response body and the WebSocket frames of a moderator session:
     absent. `GET /api/admin/moderators` with no token / wrong token.
   - **PR:** 100 POSTs from one profile (3 stored), from 200 fresh guests (global cap 300/day holds),
     oversized, deeply nested, `gpu` with control characters and 10 KB, unknown keys, no session; stored rows
     scanned for ids, IPs and user agents; the ring wraps at 2,000; a 91-day-old entry disappears.
   - **GA:** a 29-minute-old profile posts (refused); muted/banned/build-banned posters; a title of 49 chars,
     only masked words, zero-width characters; `startsAt` in the past, 14 min ahead, 7 days + 1 min ahead,
     not a number; `place: 'home'` without a pinned home, with someone else's `homeOwnerId`; 31st world
     gathering; 201st RSVP; RSVP/report on a hidden (blocked) gathering; two tabs of one profile at a
     gathering count once; a forged `gatheringStarting` cannot be sent by a client (S2C only).
   - **Rate limits:** each new bucket (`mod`, `gathering`) and the reused ones (`rest` for `/api/today` and
     `/api/perf-reading`, `report`) refuse a burst and recover after refill; the auto-mute on repeated
     rate-limit abuse still triggers for the new messages (they go through `noteRateLimited`).
   - **RS:** a client spamming `{t, resync: true}` gets at most one resend per second; resync before join is
     ignored.
4. **Phone checks in emulation:** at 390×844 and 844×390 with the jump button, the today card, a gathering
   note and the readings prompt all wanting the screen: one prompt toast at a time, nothing over a control.
   QL's one-context rule with every panel opened (Pixel 7 tier phone and a forced safe tier).
5. **Screenshots review:** `docs/screenshots/{leftovers,gatherings}/` plus phone shots of the Moderation
   section, the readings preview and the today card.

**Cannot be verified here** (to go into README "Not verified" by the briefs and QA):
- real phones: whether the one-context change actually prevents a tab kill on the owner's Pixel; the jump
  button's reach and comfort; the readings' real values (only emulated SwiftShader numbers exist here);
- WebKit / iPhone Safari: what it reports to PR (chip name, timer resolution), how the jump button and the
  card lay out, whether the intro fix behaves the same with WebKit's click synthesis;
- a hosted Postgres (the `pg` path): MO's report closing SQL and AR's count query run only on PGlite here;
- the Fly secret flow (`fly secrets set MODERATOR_PROFILES=…` restarting the machine) and a moderator acting
  from the owner's phone on the live world;
- real-world timing of gatherings across time zones (checked by unit tests with fixed offsets only).

---

## 8. Rulings

| # | Decision | Reason |
|---|---|---|
| R1 | Eight briefs: the approved six plus RS and FT as **separate** small briefs (not folded into QL) | RS is server-side net work and FT is test-infrastructure work with a possible input fix; neither shares files with QL beyond FT's call sites in the tap handler, and each has its own acceptance shape (reconnect staging; N green runs). Folding would make QL L-sized. |
| R2 | Merge order QL, FT, JB, RS, MO, PR, GA, AR; all start in parallel; AR merges after GA | Section 1. |
| R3 | No migration anywhere | `world_kv`, `activity_notes`, `reports.status` and memory cover every need. |
| R4 | QL 4: phone tier gets no second context in the world; card → flat portrait; Edit character → your own in-world character previews the look; desktop unchanged; onboarding keeps its 3D preview | A second context is what Chrome refused after the Pixel's loss; a scissored preview would compile new lit programs; the in-world self-preview adds no program, light or context. |
| R5 | QL 1 covers built roofed houses too, and "stop outside, door prompt showing" | `d328f71` made the same defect reachable on built houses; the committee's reversible call stands. |
| R6 | MO: moderator = listed **and** registered, checked per action from the session; separate `C2S.mod`; actions call existing admin functions; no change to `building.remove` | Least new authority code; the owner's Q1. |
| R7 | MO adds *Lift* (revoke) and *Stop building* to the proposal's four actions | A mistaken ban on a small touch target must be undoable from the same phone; `build_ban` already exists and is the proportionate answer to a griefing builder. |
| R8 | MO audit in a `world_kv` ring + log line, never a world event | World events feed World Memory and the Gazette. |
| R9 | Reports closed as `'closed'`, not `'resolved'` | The stored type is `'open' | 'closed'`. |
| R10 | Moderation UI inside Settings, not a new panel | No `uiStore`/`Hud.tsx` overlap with AR, PR, GA. |
| R11 | PR: exact field list, consent text, 90-day retention, in-memory per-profile cap, hour-rounded timestamps, admin read/wipe; reuse `perf.ts`/`gfxTier`/`gfxDiagnostics` | Owner Q2; nothing stored can identify a player. 90 days is the committee's reversible call. |
| R12 | PR prompt key written when shown, not when answered | "At most once" must survive a crash or a reload. |
| R13 | GA RSVPs in `world_kv` JSON, not `world_sets` | `world_sets` cannot remove a member (no un-RSVP). |
| R14 | GA new event kind `'gathering_held'`; Gazette names place and count only | `'gathering'` is taken; a title removed later must not persist in a compiled issue. |
| R15 | GA `'home'` only when the home is pinned on the map | An unpinned home's position is private. |
| R16 | GA attendance threshold 2; nothing announced below | One person is not a gathering; never a public "0 came". |
| R17 | GA picks up admin/moderator removals by a 30 s refresh, not by editing the activities service | Keeps `activities/*` untouched; 30 s is acceptable for a removal. |
| R18 | One custom prompt toast at a time via `promptSlot.ts` (gathering > keep-place > reading), all yielding to the helper invite and letter toasts | Three new prompts on a 390 px phone. |
| R19 | AR counts "visitors in the last day" (profiles seen in 24 h), not "today" | UTC midnight is nobody's midnight; profiles, not people, hence "visitors". |
| R20 | AR fountain line says "at least N more people", never "today" | The fountain counts cumulatively and also needs contributions. |
| R21 | AR's keep-place note reuses Settings' existing Create account | No second account form. |
| R22 | JB button in a fixed slot above the action button's position, `requestJump(null)` | The action button is not always present; same path as Space. |
| R23 | RS reuses `C2S.timeSync {resync: true}` and its 1/s limit via `WeatherService.onResync` | The client already sends it on every same-session resume; no protocol growth. |
| R24 | RS replays a missed order note once, deduped by `at` | A note lost in a blip is lost for good today; a duplicate toast would be worse. |
| R25 | FT: evidence before fixes; product fix in `UsedTapGuard` (600 ms own window + camera re-frame) only if logs confirm; overlay test becomes work-count + relative timing; N = 12 | The test must stay meaningful; a slow phone hits the same double-tap defect. |
| R26 | New suites on ports 2708-2712, 2714, 2715 (proxy 2724) | 2700-2707 and 2713 are taken. |

## 9. Needs owner (short list)

1. **Set yourself as moderator after deploy:** open Settings → You → Your island id → Copy, then
   `fly secrets set MODERATOR_PROFILES=<id>` (restarts the server; players see a few seconds' disconnect).
   Only you can do this; nothing else in the cycle waits on it.
2. **A real-device check on your Pixel** after deploy: open a player card and Edit character (no second 3D
   view, the world survives), try the jump button, and send one reading (it is the first real phone
   number we will have). Real devices cannot be checked here.
3. **Deploying** stays your step (`fly deploy`).

Reversible committee calls you may change at any time: the 90-day retention of readings, the gathering
attendance threshold of 2, the moderator durations, the Gazette line without the gathering's title.
Nothing in this cycle costs money, needs an external service, or removes anything you asked for. The
currency stays out (Q5).
