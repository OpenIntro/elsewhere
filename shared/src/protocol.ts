/**
 * Wire contract between client and server.
 *
 *  - ROOM_NAME: the single Colyseus room type (one instance ≈ one world shard).
 *  - C2S / S2C: message type names + payload types for room messages.
 *  - Synced state *shape* (what the Colyseus schema exposes to clients) as
 *    plain interfaces: the server's schema classes implement these, the client
 *    reads room.state through them.
 *  - REST routes + request/response types.
 *
 * Rules: everything here is JSON-serializable; numbers are finite; strings
 * from users are sanitized/length-limited by the server before rebroadcast.
 */
import type { Appearance } from './appearance.js';
import type { BuildRefusal, PieceKind, Rect } from './building.js';
import type { HomeRefusal } from './homes.js';
import type { GatheringPayload, GatheringResultPayload, GatheringStartingPayload, GatheringsPayload } from './gatherings.js';
import type { GazetteIssue, WorldEvent, WorldEventKind } from './memory.js';
import type { DiscoveryId, ItemId } from './world/items.js';
import type { LocationId } from './world/locations.js';
import type { Season, SeasonPhase, WeatherKind, WeatherSample } from './weather.js';
import type { ModActionPayload, ModReportsPayload, ModResultPayload, ModStatusPayload } from './modTools.js';

export const ROOM_NAME = 'world';

// ---------------------------------------------------------------------------
// Shared enums
// ---------------------------------------------------------------------------

/** Brief JP (appended): `jump` — a hop is in the air (server-set with `animSeq++`; clients draw the arc). */
export const ANIM_STATES = ['idle', 'walk', 'run', 'sit', 'wave', 'dance', 'interact', 'jump'] as const;
export type AnimState = (typeof ANIM_STATES)[number];
/** Animations the client may claim in a move message (others are server-driven). */
export const LOCOMOTION_ANIMS = ['idle', 'walk', 'run'] as const satisfies readonly AnimState[];
export type LocomotionAnim = (typeof LOCOMOTION_ANIMS)[number];

export const EMOTES = ['wave', 'dance'] as const;
export type EmoteId = (typeof EMOTES)[number];

/** Allowed reaction emoji (server rejects others). */
export const REACTIONS = ['❤️', '😂', '😮', '👏', '👋', '✨', '🎉', '😢', '🙌', '🌙'] as const;
export type ReactionEmoji = (typeof REACTIONS)[number];

export type ChatChannel = 'proximity' | 'global' | 'private' | 'system';

export type ReportReason = 'harassment' | 'spam' | 'inappropriate_name' | 'inappropriate_content' | 'cheating' | 'other';

export type ErrorCode =
  | 'bad_request'
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'rate_limited'
  | 'too_far'
  | 'occupied'
  | 'cooldown'
  | 'blocked'
  | 'invalid_name'
  | 'name_taken'
  | 'message_too_long'
  | 'not_implemented'
  | 'protocol_mismatch'
  | 'room_full'
  | 'internal';

// ---------------------------------------------------------------------------
// Join
// ---------------------------------------------------------------------------

/** Options passed to client.joinOrCreate(ROOM_NAME, options). */
export interface JoinOptions {
  protocolVersion: number;
  /** Session token from REST (guest or registered). If absent the server creates an ephemeral guest. */
  token?: string;
  /** Used only for ephemeral guests / first visit; registered profiles use stored values. */
  name?: string;
  appearance?: Appearance;
  /**
   * Client hint when re-joining after the previous session was lost (server
   * restart / reconnection grace expired): where the player was standing.
   * Optional for the server to honour; if it does it must validate it
   * (isWalkable, inside the world) and may ignore it (e.g. if too old).
   */
  resume?: { x: number; z: number; rot: number };
}

// ---------------------------------------------------------------------------
// Synced room state (read-only on the client)
// ---------------------------------------------------------------------------

export interface PlayerStateView {
  /** Colyseus sessionId (key in `players`). */
  id: string;
  /** Stable profile id (guest or registered). */
  profileId: string;
  name: string;
  /** JSON-encoded Appearance (sanitized). Parse with parseAppearanceJson. */
  appearance: string;
  x: number;
  y: number;
  z: number;
  /** Yaw in radians. */
  rot: number;
  anim: AnimState;
  /** Seat ref "<interactableId>#<index>" or "" when standing. */
  seat: string;
  /** Item currently held, or "". */
  held: ItemId | '';
  /** Increments every time an emote/anim one-shot is (re)triggered so clients can restart it. */
  animSeq: number;
  /** Current location id, or "" when between places. */
  location: LocationId | '';
  /** True while composing a chat message (speech-bubble typing indicator). */
  typing: boolean;
  /**
   * Brief SE (appended): storey the player walks on (0 = ground). Server-authoritative; always 0
   * unless BUILD_UPSTAIRS is on and the player climbed stairs (stage 1: no stairs exist).
   */
  level: number;
}

/** Generic per-object synced state. Meaning by interactable kind:
 *  - bench/chair:     value = bitmask of occupied seat indexes
 *  - door:            active = open
 *  - streetlight/lantern: active = on (server may follow the clock unless toggled)
 *  - bell:            value = total rings (increments on ring)
 *  - pickup:          holder = sessionId holding it ("" = available at its spot); active = present at spot
 *  - fountain:        value = transformation stage (0..n)
 *  - portal:          active = awake
 *  - rune:            active = currently lit; holder = sessionId touching it
 */
export interface ObjectStateView {
  id: string;
  active: boolean;
  value: number;
  holder: string;
  /** Server unix ms of last change. */
  updatedAt: number;
}

export interface WorldStateView {
  /** Clock epoch (unix ms) + day length; derive time with clock.worldTimeAt(). */
  clockEpoch: number;
  dayLengthMs: number;
  players: MapLike<PlayerStateView>;
  objects: MapLike<ObjectStateView>;
  /** Building keepers (world characters — NOT players; see activities.ts). */
  keepers?: MapLike<KeeperStateView>;
  /** Shared building-activity state keyed by activities.ts ACTIVITY_KEYS. */
  activities?: MapLike<ActivityStateView>;
}

/**
 * A keeper: a character of the world (barista, shopkeeper, archivist, tinkerer).
 * Never a player: not in `players`, not counted online, never speaks in chat.
 */
export interface KeeperStateView {
  id: string;
  x: number;
  z: number;
  rot: number;
  /** 'idle' | 'walk' | 'interact'. */
  anim: string;
  /** Increments when a one-shot gesture restarts. */
  animSeq: number;
  /** On duty (the building is open). */
  present: boolean;
  /** What they are doing ("wiping the counter"). */
  task: string;
}

/** Generic synced activity state; meaning per key documented on activities.ts ACTIVITY_KEYS. */
export interface ActivityStateView {
  id: string;
  active: boolean;
  value: number;
  holder: string;
  /** JSON (parse with parseActivityData). */
  data: string;
  updatedAt: number;
}

/** Minimal read interface satisfied by Colyseus MapSchema on the client. */
export interface MapLike<V> {
  get(key: string): V | undefined;
  forEach(cb: (value: V, key: string) => void): void;
  readonly size: number;
}

// ---------------------------------------------------------------------------
// Client → Server messages
// ---------------------------------------------------------------------------

export const C2S = {
  move: 'move',
  stand: 'stand',
  emote: 'emote',
  reaction: 'reaction',
  chat: 'chat',
  whisper: 'whisper',
  typing: 'typing',
  interact: 'interact',
  dropItem: 'drop_item',
  mailSend: 'mail_send',
  mailRead: 'mail_read',
  updateProfile: 'update_profile',
  block: 'block',
  unblock: 'unblock',
  mute: 'mute',
  unmute: 'unmute',
  report: 'report',
  /** Building: place a piece (server validates everything, see shared/src/building.ts). */
  buildPlace: 'build_place',
  /** Building: remove one of your own pieces. */
  buildRemove: 'build_remove',
  /** Always-available rescue: teleport to the Town Square (rate limited). */
  unstuck: 'unstuck',
  /** Building: ask for the full piece snapshot again (after an automatic reconnection). */
  buildSync: 'build_sync',
  /** Building: clear a bush / small rock (server validates range, zones, caps). */
  buildClear: 'build_clear',
  /** Building: change the words on one of your signs. */
  buildEditText: 'build_edit_text',
  /** A building activity action (order a drink, pin a notice, vote, sign a guest book…). */
  activity: 'activity',
  /** One piano note (café piano; heard by everyone in or near the café). */
  pianoNote: 'piano_note',
  /** Homes: make the house this piece of yours belongs to your home (a second one moves it). */
  homeSet: 'home_set',
  /** Homes: stop calling your house home. */
  homeClear: 'home_clear',
  /** Homes: show / hide your home on the island map (off by default). */
  homePin: 'home_pin',
  /** Letters (server/src/letters): post a letter from the Post House writing desk. */
  letterSend: 'letter_send',
  /** Letters: open your pigeonhole (needs reach of the pigeonholes; marks them read). */
  letterList: 'letter_list',
  /** Letters: throw away one of your letters. */
  letterDelete: 'letter_delete',
  /** Letters: report one of your letters (its text goes with the report). */
  letterReport: 'letter_report',
  /** Letters: who you may write to right now. */
  letterRecipients: 'letter_recipients',
  /** Letters: switch receiving letters on / off. */
  lettersReceive: 'letters_receive',
  /** Help build my home (server/src/homes/helpers.ts): invite / accept / decline / uninvite / leave / list. */
  homeHelper: 'home_helper',
  /** Brief JP: jump along `yaw` (the server computes the hop and its landing; see shared/src/jump.ts). */
  jump: 'jump',
  /** Brief MN: order one line of a menu board (free: there is no money in Elsewhere). */
  menuOrder: 'menu_order',
  /** Server-time sync: ask for the server's clock (answered with S2C.timeSync; changes nothing). */
  timeSync: 'time_sync',
  /** Brief MO: a moderator action (server checks the session's profile against MODERATOR_PROFILES every time). */
  mod: 'mod',
  /** Brief GA: gatherings — post / rsvp / unrsvp / cancel / list / report. */
  gathering: 'gathering',
  /** Brief TD: take down all of my own holiday pieces (wreaths, holiday trees) in one go. */
  buildTakeDownSeasonal: 'build_take_down_seasonal',
  /** Brief SD: take today's seed packet at the Seed House box. */
  gardenTake: 'garden_take',
  /** Brief SD: plant my packet in a free plot. */
  gardenPlant: 'garden_plant',
  /** Brief SD: water a planted plot (once per plant per garden day). */
  gardenWater: 'garden_water',
} as const;
export type C2SType = (typeof C2S)[keyof typeof C2S];

export interface MovePayload {
  /** Client-predicted position after this move. Server validates speed + collision. */
  x: number;
  z: number;
  rot: number;
  anim: LocomotionAnim;
  /** Monotonic per-client sequence; echoed in corrections. */
  seq: number;
  /**
   * Brief SE (appended, optional): the level the client believes it is on. Never trusted: a claim
   * that differs from the server's level is answered with a correction.
   */
  level?: number;
}
export type StandPayload = Record<string, never>;
/** Brief JP: a jump. The server plans the hop itself (`planJump`); it never trusts a landing. */
export interface JumpPayload {
  /** The same per-client sequence as moves (echoed in the `jump` correction). */
  seq: number;
  /** The facing to jump along (radians, as `rot`). */
  yaw: number;
  /**
   * Where the client predicted it lands (optional). Never applied: it only tells the server whether
   * the client needs a `jump` correction.
   */
  x?: number;
  z?: number;
}
export interface EmotePayload {
  emote: EmoteId;
}
export interface ReactionPayload {
  emoji: ReactionEmoji;
  /** Optional target player sessionId (reaction floats over them). */
  target?: string;
}
export interface ChatPayload {
  channel: 'proximity' | 'global';
  text: string;
}
export interface WhisperPayload {
  /** Recipient sessionId. */
  to: string;
  text: string;
}
export interface TypingPayload {
  typing: boolean;
}
export interface InteractPayload {
  /** Interactable id from world/interactables.ts. */
  id: string;
  /** Optional verb for multi-action objects (e.g. mailbox "read" | "send"); default action otherwise. */
  action?: string;
}
export type DropItemPayload = Record<string, never>;
export interface MailSendPayload {
  mailboxId: string;
  text: string;
}
export interface MailReadPayload {
  mailboxId: string;
}
export interface UpdateProfilePayload {
  name?: string;
  appearance?: Appearance;
}
export interface TargetPayload {
  /** Target sessionId (player currently in the room). Server maps it to a profileId so blocks persist. */
  target?: string;
  /**
   * Target profile id — works for players who are offline / not in this room
   * (e.g. unblock from a list after a reload). Either `target` or `profileId` is required;
   * `profileId` wins when both are given.
   */
  profileId?: string;
}

/** A blocked/muted profile as listed for its owner. */
export interface RelationEntry {
  profileId: string;
  /** Current display name ("" if the profile no longer exists). */
  name: string;
}
export interface ReportPayload {
  target: string;
  /** Report by profile instead (offline players, owners of built pieces); wins over `target`. */
  profileId?: string;
  reason: ReportReason;
  details?: string;
  /** Chat message ids relevant to the report. */
  messageIds?: string[];
}

export interface BuildPlacePayload {
  /** Client request id, echoed in S2C.buildResult. */
  reqId: number;
  kind: PieceKind;
  /** Variant id from the catalog (e.g. "oak"). */
  variant: string;
  /** Piece centre, multiples of CONFIG.building.grid. */
  x: number;
  z: number;
  /** Quarter turns 0..3 (yaw = rot * PI/2). */
  rot: number;
  /** Storey index 0..CONFIG.building.maxLevel. */
  level: number;
  /** Signs only: the text (sanitized, filtered and length-capped by the server). */
  text?: string;
  /** House roof only: { w, d, style: 'gable' | 'hip', pitch: 0 | 1 } (shared/src/building.ts RoofParams). */
  params?: { w: number; d: number; style: string; pitch: number; overhang?: number };
}
export interface BuildRemovePayload {
  reqId: number;
  id: string;
}
/** Brief TD: take down the sender's own festive pieces (answered with S2C.buildResult action 'takeDown'). */
export interface BuildTakeDownSeasonalPayload {
  reqId: number;
}
export type UnstuckPayload = Record<string, never>;

/**
 * Building activity request. `station` is a station / keeper interactable id
 * (activities.ts), or 'drink' for actions on the drink in your hand.
 * Actions: order {item: DrinkId} · sip · take {item} · pin {text} · remove {entryId}
 * · report {entryId} · vote {option} · sign {text}. Station taps (work, light,
 * kettle, mend) go through C2S.interact.
 */
export interface ActivityPayload {
  station: string;
  action: string;
  item?: string;
  text?: string;
  option?: number;
  entryId?: string;
}
export interface PianoNotePayload {
  /** 0..PIANO_NOTES-1 (0 = C4). */
  note: number;
}

export interface C2SPayloads {
  [C2S.move]: MovePayload;
  [C2S.stand]: StandPayload;
  [C2S.emote]: EmotePayload;
  [C2S.reaction]: ReactionPayload;
  [C2S.chat]: ChatPayload;
  [C2S.whisper]: WhisperPayload;
  [C2S.typing]: TypingPayload;
  [C2S.interact]: InteractPayload;
  [C2S.dropItem]: DropItemPayload;
  [C2S.mailSend]: MailSendPayload;
  [C2S.mailRead]: MailReadPayload;
  [C2S.updateProfile]: UpdateProfilePayload;
  [C2S.block]: TargetPayload;
  [C2S.unblock]: TargetPayload;
  [C2S.mute]: TargetPayload;
  [C2S.unmute]: TargetPayload;
  [C2S.report]: ReportPayload;
  [C2S.buildPlace]: BuildPlacePayload;
  [C2S.buildRemove]: BuildRemovePayload;
  [C2S.unstuck]: UnstuckPayload;
  [C2S.buildSync]: Record<string, never>;
  [C2S.buildClear]: BuildClearPayload;
  [C2S.buildEditText]: BuildEditTextPayload;
  [C2S.activity]: ActivityPayload;
  [C2S.pianoNote]: PianoNotePayload;
  [C2S.homeSet]: HomeSetPayload;
  [C2S.homeClear]: Record<string, never>;
  [C2S.homePin]: HomePinPayload;
  [C2S.letterSend]: LetterSendPayload;
  [C2S.letterList]: Record<string, never>;
  [C2S.letterDelete]: LetterIdPayload;
  [C2S.letterReport]: LetterReportPayload;
  [C2S.letterRecipients]: Record<string, never>;
  [C2S.lettersReceive]: LettersReceivePayload;
  [C2S.homeHelper]: HomeHelperPayload;
  [C2S.jump]: JumpPayload;
  [C2S.menuOrder]: MenuOrderPayload;
  [C2S.timeSync]: TimeSyncRequest;
  [C2S.mod]: ModActionPayload;
  [C2S.gathering]: GatheringPayload;
  [C2S.buildTakeDownSeasonal]: BuildTakeDownSeasonalPayload;
  [C2S.gardenTake]: GardenTakePayload;
  [C2S.gardenPlant]: GardenPlotPayload;
  [C2S.gardenWater]: GardenPlotPayload;
}

/** Server-time sync request: `t` is the client's own clock at sending, echoed back untouched. */
export interface TimeSyncRequest {
  t: number;
  /**
   * After an automatic reconnection into the same session (broadcasts sent while the socket was down are
   * lost): also resend this session's current S2C.weather. At most one resend per second per session.
   */
  resync?: boolean;
}
/** Server-time sync answer (to the asker only): the echoed `t` and the server's unix ms when it answered. */
export interface TimeSyncPayload {
  t: number;
  serverTime: number;
}

// ---------------------------------------------------------------------------
// Server → Client messages
// ---------------------------------------------------------------------------

export const S2C = {
  welcome: 'welcome',
  correction: 'correction',
  chat: 'chat',
  emote: 'emote',
  reaction: 'reaction',
  interactResult: 'interact_result',
  objectEvent: 'object_event',
  worldEvent: 'world_event',
  discovery: 'discovery',
  mail: 'mail',
  moderation: 'moderation',
  profile: 'profile',
  notice: 'notice',
  rateLimited: 'rate_limited',
  error: 'error',
  /** Building: all pieces of the world, in chunks, right after joining. */
  buildSnapshot: 'build_snapshot',
  /** Building: a piece was placed (everyone in the world). */
  buildPlaced: 'build_placed',
  /** Building: pieces were removed (everyone in the world). */
  buildRemoved: 'build_removed',
  /** Building: outcome of the requester's place/remove. */
  buildResult: 'build_result',
  /** Building: bushes / rocks cleared (everyone in the world). */
  natureCleared: 'nature_cleared',
  /** Building: cleared bushes / rocks grew back or were restored (everyone in the world). */
  natureRestored: 'nature_restored',
  /** Building: a piece changed (sign text edited). */
  buildUpdated: 'build_updated',
  /** Outcome of the requester's C2S.activity. */
  activityResult: 'activity_result',
  /** A piano note someone played (everyone in or near the café). */
  pianoNote: 'piano_note',
  /** One-shot activity effects for people nearby (tool sounds, cups, kettle whistle…). */
  activityEvent: 'activity_event',
  /** Homes: every home of the world (after the build snapshot and after C2S.buildSync). */
  homes: 'homes',
  /** Homes: one home was made, moved, renamed, pinned / unpinned, or cleared (everyone in the world). */
  homeChanged: 'home_changed',
  /** Homes: outcome of the requester's homeSet / homeClear / homePin. */
  homeResult: 'home_result',
  /** Letters: the requester's pigeonhole (answer to letterList). */
  letters: 'letters',
  /** Letters: who the requester may write to (answer to letterRecipients). */
  letterRecipients: 'letter_recipients',
  /** Letters: how many unread letters wait for you (your own sessions only; never tells a sender anything). */
  lettersWaiting: 'letters_waiting',
  /** Letters: outcome of the requester's send / delete / report / receive switch. */
  letterResult: 'letter_result',
  /** Things by your home's door: a home's guest book (answer to opening it; pushed again to open viewers on every change). */
  homeBook: 'home_book',
  /** Things by your home's door: outcome of the requester's sign / remove / report. */
  homeBookResult: 'home_book_result',
  /** Help build my home: your helpers, the homes you help with and the invitations waiting for you (your own sessions only). */
  homeHelpers: 'home_helpers',
  /** Help build my home: outcome of the requester's C2S.homeHelper. */
  homeHelperResult: 'home_helper_result',
  /** Building (Brief GZ): the styles the town has unlocked at the Workshop changed (every room instance of the world). */
  buildUnlocked: 'build_unlocked',
  /** Brief MN: the outcome of the requester's C2S.menuOrder (the orderer only). */
  menuResult: 'menu_result',
  /** Brief MN: today's order counts of one menu (its builder's own sessions only), with the once-a-minute note. */
  menuTally: 'menu_tally',
  /** Cycle 08w (Brief WS): the world's season, winter-lights period, weather and snow cover. To each
   *  joining session right after its welcome, and to the room whenever it changes. Clients only render it. */
  weather: 'weather',
  /** Server-time sync: the answer to the requester's C2S.timeSync (the requester only). */
  timeSync: 'time_sync',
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
  /** Brief SD: the garden as this player may see it (on join, on change, after each of their requests). */
  garden: 'garden',
  /** Brief SD: the answer to this player's own garden request. */
  gardenResult: 'garden_result',
} as const;
export type S2CType = (typeof S2C)[keyof typeof S2C];

export interface ProfileSummary {
  profileId: string;
  name: string;
  appearance: Appearance;
  kind: 'guest' | 'registered';
  discoveries: DiscoveryId[];
  firstVisitAt: number;
  visits: number;
  /** Items this profile has ever picked up (collection, unique). */
  inventory?: ItemId[];
  /** Registered accounts only (lower-case login name). */
  username?: string;
  /** Simple activity counters (chats, bellRings, fountainTouches, seatsTaken, itemsPicked, mailSent, …). */
  stats?: Record<string, number>;
}

export interface WelcomePayload {
  sessionId: string;
  /** Server unix ms at send time, for client clock offset. */
  serverTime: number;
  clockEpoch: number;
  dayLengthMs: number;
  profile: ProfileSummary;
  /** Profile ids this player has blocked / muted (client hides their chat). */
  blocked: string[];
  muted: string[];
  /** Same lists with display names, for a manage-blocks UI (also GET API.relations). */
  blockedProfiles?: RelationEntry[];
  mutedProfiles?: RelationEntry[];
  /** Recent global/system chat so the log is not empty on join. */
  recentChat: ChatMessage[];
  /** Persistent collective facts. */
  world: {
    fountainStage: number;
    fountainContributors: number;
    portalAwake: boolean;
    /** Times the portal has ever been woken (persistent). */
    portalAwakenings?: number;
    /** Unix ms when the portal falls dormant again (0 when dormant). */
    portalAwakeUntil?: number;
  };
  /** Brief ST (appended): BUILD_UPSTAIRS — stairs can be built and climbed (absent: on). */
  upstairs?: boolean;
  /** Brief JP (appended): PLAYER_JUMP — Space / a double-tap jumps (absent: on). */
  jump?: boolean;
}

export interface CorrectionPayload {
  /** Authoritative position the client must snap/blend to. */
  x: number;
  z: number;
  y: number;
  /** Last move seq the server processed. */
  seq: number;
  /** Brief LD (appended): `climb` — the server moved you up or down a ladder (clients draw the climb). */
  /** Brief JP (appended): `jump` — where the server landed your jump (or kept you, when it refused it). */
  reason: 'speed' | 'collision' | 'seated' | 'teleport' | 'invalid' | 'climb' | 'jump';
  /** Brief ST (appended): the level the server has you on (absent: 0, the ground). */
  level?: number;
}

export interface ChatMessage {
  id: string;
  channel: ChatChannel;
  /** Sender sessionId ("" for system). */
  from: string;
  fromProfileId: string;
  fromName: string;
  /** Private only: recipient sessionId. */
  to?: string;
  toName?: string;
  text: string;
  ts: number;
  /** Lower-cased display names mentioned via @name (server-extracted). */
  mentions: string[];
  /**
   * Set when the speaker stood on the café stage ('cafe_stage') or at the Town Hall lectern
   * ('hall_lectern'): the line carried through the whole building.
   */
  stage?: 'cafe_stage' | 'hall_lectern';
}

export interface EmoteEvent {
  sessionId: string;
  emote: EmoteId;
  ts: number;
}

export interface ReactionEvent {
  sessionId: string;
  emoji: ReactionEmoji;
  target?: string;
  ts: number;
}

/** Response to an InteractPayload (only to the requester). */
export interface InteractResult {
  id: string;
  ok: boolean;
  error?: ErrorCode;
  /** Kind-specific UI payload, e.g. { panel: 'sign', title, text } | { panel: 'gazette' } | { panel: 'memory' } | { panel: 'mailbox', ... }. */
  ui?: InteractUi;
}

export type InteractUi =
  | { panel: 'sign' | 'inspect'; title: string; text: string }
  | { panel: 'gazette' }
  | { panel: 'memory' }
  | { panel: 'mailbox'; mailboxId: string; canSend: boolean }
  | { panel: 'discovery'; discoveryId: DiscoveryId; name: string; text: string; firstTime: boolean }
  /** A building activity / keeper panel (station or keeper interactable id). `message` = what just happened, if anything. */
  | { panel: 'activity'; station: string; message?: string }
  /** Brief MN: a menu board's read panel (`rev`: the menu as the server holds it now). */
  | { panel: 'menu'; pieceId: string; rev: string };

/** One-shot effects everyone nearby should see/hear (bell ring, door creak, splash). */
export interface ObjectEvent {
  id: string;
  kind:
    | 'bell_rung'
    | 'door_opened'
    | 'door_closed'
    | 'light_on'
    | 'light_off'
    | 'picked_up'
    | 'dropped'
    | 'fountain_ripple'
    | 'rune_lit'
    | 'rune_faded'
    | 'portal_awake'
    | 'portal_sleep'
    /** Several distinct players rang the bell close together: it answers with a different voice. */
    | 'bell_chorus'
    /** The bell rung at world-midnight. */
    | 'bell_midnight'
    /** The fountain changed stage (also visible as objects['fountain'].value). */
    | 'fountain_stage';
  by: string;
  byName: string;
  ts: number;
  /** Optional kind-specific numbers (e.g. bell_chorus: { voices }, fountain_stage: { stage }). */
  data?: Record<string, string | number | boolean>;
}

/** A World Memory event worth surfacing as a toast/banner (collective milestones etc.). */
export interface WorldEventNotice {
  event: WorldEvent;
  headline: string;
}

export interface DiscoveryEvent {
  discoveryId: DiscoveryId;
  name: string;
  text: string;
  firstTime: boolean;
}

export interface MailNote {
  id: string;
  mailboxId: string;
  fromProfileId: string;
  fromName: string;
  text: string;
  ts: number;
}

export interface MailPayload {
  mailboxId: string;
  notes: MailNote[];
}

export interface ModerationAck {
  action: 'blocked' | 'unblocked' | 'muted' | 'unmuted' | 'reported';
  targetProfileId: string;
  targetName: string;
}

export interface NoticePayload {
  level: 'info' | 'success' | 'warning' | 'error';
  code?: string;
  text: string;
}

export interface RateLimitedPayload {
  action: string;
  retryInMs: number;
}

export interface ErrorPayload {
  code: ErrorCode;
  message: string;
  /** The C2S message type that caused it, if any. */
  inResponseTo?: C2SType;
}

/** A placed piece as the server stores it (y is authoritative, computed by the server). */
export interface PieceView {
  id: string;
  kind: PieceKind;
  variant: string;
  x: number;
  z: number;
  rot: number;
  level: number;
  /** Base height (metres). */
  y: number;
  ownerId: string;
  ownerName: string;
  text?: string;
  /** Parametric pieces (house roof): compact JSON of RoofParams. */
  params?: string;
  /** Helper pieces (shared/src/helpers.ts): the home owner it was placed for. */
  hostId?: string;
}

/**
 * Compact snapshot row: [id, kindIndex, variantIndex, x*2, z*2, rot, level, y in cm, ownerIndex, text, params, hostId].
 * kindIndex / variantIndex index PIECE_KINDS / the piece's `variants`; ownerIndex indexes `owners`.
 * params ('' when none) is present when params or hostId is; hostId only for helper pieces.
 */
export type PieceWire = [string, number, number, number, number, number, number, number, number, string, string?, string?];

export interface BuildSnapshotPayload {
  /** First chunk: drop everything known so far. */
  reset: boolean;
  /** Last chunk. */
  done: boolean;
  /** Pieces in the whole snapshot. */
  total: number;
  /** [profileId, name] referenced by ownerIndex. */
  owners: [string, string][];
  pieces: PieceWire[];
  /** First chunk only: ids of bushes / rocks currently cleared. */
  cleared?: string[];
  /** First chunk only (Brief GZ): unlock ids the town has earned at the Workshop (catalog `unlockedBy`). */
  unlocked?: string[];
}
/** Brief GZ: the whole unlocked set, after a Workshop project that unlocks styles is finished. */
export interface BuildUnlockedPayload {
  unlocked: string[];
}
export interface BuildClearPayload {
  reqId: number;
  /** Bush / rock id (shared/src/world/nature.ts). */
  id: string;
}
export interface BuildEditTextPayload {
  reqId: number;
  id: string;
  text: string;
}
export interface NatureClearedPayload {
  ids: string[];
  /** sessionId of the clearer ("" if not in this room). */
  by: string;
}
export interface NatureRestoredPayload {
  ids: string[];
  /** Grew back on its own, or restored by a moderator. */
  by: 'regrow' | 'admin';
}
export interface BuildUpdatedPayload {
  piece: PieceView;
}
export interface BuildPlacedPayload {
  piece: PieceView;
  /** sessionId of the builder ("" if not in this room). */
  by: string;
}
export interface BuildRemovedPayload {
  ids: string[];
  /** Who removed them: the owner, or a moderator (admin tools). */
  by: 'owner' | 'admin' | 'melt'; // 'melt': Brief BL: a snowman melted
}
export interface BuildResultPayload {
  reqId: number;
  action: 'place' | 'remove' | 'clear' | 'edit' | 'takeDown';
  /** A placement blocked by a clearable bush / rock: which one (the client offers "Clear"). */
  natureId?: string;
  ok: boolean;
  reason?: BuildRefusal;
  /** Short human-readable reason (shown next to the ghost). */
  message?: string;
  pieceId?: string;
  /** Brief MN: a refused menu names the field ("title", "line 3 item", "lines"). */
  field?: string;
  /** Brief TD: pieces taken down / pieces left because they hold something up or someone is on them. */
  removed?: number;
  skipped?: number;
}

export interface ActivityResultPayload {
  station: string;
  action: string;
  ok: boolean;
  error?: ErrorCode;
  /** Short human-readable outcome ("Mara hands you a coffee."). */
  message?: string;
  /** Per-player facts for the panel (e.g. { voted: 1 }, { taken: 1, limit: 1 }). */
  data?: Record<string, string | number | boolean>;
}
export interface PianoNoteEvent {
  /** Player sessionId. */
  by: string;
  note: number;
  ts: number;
}
export interface ActivityEvent {
  kind: 'tool' | 'cup' | 'sip' | 'drink_done' | 'kettle_on' | 'kettle_whistle' | 'hearth_lit' | 'hearth_out' | 'pin' | 'vote' | 'sign' | 'mend' | 'take' | 'stage' | 'project_stage' | 'project_done';
  station: string;
  /** Player sessionId ('' = the world itself, e.g. a kettle coming to the boil). */
  by: string;
  x: number;
  z: number;
  data?: Record<string, string | number | boolean>;
}

export interface S2CPayloads {
  [S2C.welcome]: WelcomePayload;
  [S2C.correction]: CorrectionPayload;
  [S2C.chat]: ChatMessage;
  [S2C.emote]: EmoteEvent;
  [S2C.reaction]: ReactionEvent;
  [S2C.interactResult]: InteractResult;
  [S2C.objectEvent]: ObjectEvent;
  [S2C.worldEvent]: WorldEventNotice;
  [S2C.discovery]: DiscoveryEvent;
  [S2C.mail]: MailPayload;
  [S2C.moderation]: ModerationAck;
  [S2C.profile]: ProfileSummary;
  [S2C.notice]: NoticePayload;
  [S2C.rateLimited]: RateLimitedPayload;
  [S2C.error]: ErrorPayload;
  [S2C.buildSnapshot]: BuildSnapshotPayload;
  [S2C.buildPlaced]: BuildPlacedPayload;
  [S2C.buildRemoved]: BuildRemovedPayload;
  [S2C.buildResult]: BuildResultPayload;
  [S2C.natureCleared]: NatureClearedPayload;
  [S2C.natureRestored]: NatureRestoredPayload;
  [S2C.buildUpdated]: BuildUpdatedPayload;
  [S2C.activityResult]: ActivityResultPayload;
  [S2C.pianoNote]: PianoNoteEvent;
  [S2C.activityEvent]: ActivityEvent;
  [S2C.homes]: HomesPayload;
  [S2C.homeChanged]: HomeChangedPayload;
  [S2C.homeResult]: HomeResultPayload;
  [S2C.letters]: LettersPayload;
  [S2C.letterRecipients]: LetterRecipientsPayload;
  [S2C.lettersWaiting]: LettersWaitingPayload;
  [S2C.letterResult]: LetterResultPayload;
  [S2C.homeBook]: HomeBookPayload;
  [S2C.homeBookResult]: HomeBookResultPayload;
  [S2C.homeHelpers]: HomeHelpersPayload;
  [S2C.homeHelperResult]: HomeHelperResultPayload;
  [S2C.buildUnlocked]: BuildUnlockedPayload;
  [S2C.menuResult]: MenuResultPayload;
  [S2C.menuTally]: MenuTallyPayload;
  [S2C.weather]: WeatherPayload;
  [S2C.timeSync]: TimeSyncPayload;
  [S2C.modStatus]: ModStatusPayload;
  [S2C.modResult]: ModResultPayload;
  [S2C.modReports]: ModReportsPayload;
  [S2C.gatherings]: GatheringsPayload;
  [S2C.gatheringResult]: GatheringResultPayload;
  [S2C.gatheringStarting]: GatheringStartingPayload;
  [S2C.garden]: GardenPayload;
  [S2C.gardenResult]: GardenResultPayload;
}

// ---------------------------------------------------------------------------
// Cycle 08w (Brief WS): seasons and weather (shared/src/weather.ts; server/src/weather)
// ---------------------------------------------------------------------------

export interface WeatherPayload {
  /** The server's season (one world season by the server's UTC date, or SEASON_FORCE). */
  season: Season;
  /** The winter-lights period (1 Dec – 6 Jan UTC, or FESTIVE_FORCE / admin override). */
  festive: boolean;
  /** What is falling now (after the ramp). `rain` is never sent this cycle. */
  kind: WeatherKind;
  /** 0..1 strength of `kind`. */
  intensity: number;
  /** What it was before this change; clients fade from it. Equal to {kind, intensity} on the first send. */
  from: WeatherSample;
  /** Server unix ms when the current state began, and the fade length (CONFIG.weather.rampMs). */
  since: number;
  rampMs: number;
  /** 0..1 snow lying on the ground (visual only; changes slowly). */
  snowCover: number;
  /** Server unix ms of the next slot boundary (information only; the server still decides). */
  nextChangeAt: number;
  /** An operator override (env or admin) is in force. */
  forced: boolean;
  /** WEATHER_PHONE_PARTICLES (default true): phone/safe clients may draw falling snow. */
  particlesOnPhones: boolean;
  /** Cycle 09 (Brief TW): the land's phase (server date, SEASON_PHASE_FORCE or admin). Old clients ignore it. */
  phase?: SeasonPhase;
  /** Cycle 09 (Brief TW): 0..1 inside the phase, rounded to 1/16. */
  phaseProgress?: number;
  /** Cycle 09 (Brief RA): 0..1 how wet the ground is (rounded to CONFIG.weather.wet.quantum); 0 or absent before RA. */
  wetness?: number;
}

// ---------------------------------------------------------------------------
// Brief MN: menu boards and orders (shared/src/building/menu.ts; server/src/building)
// ---------------------------------------------------------------------------

/** Order one line of a menu. The server takes the item from its own stored menu; the client never sends a name or price. */
export interface MenuOrderPayload {
  /** The menu piece. */
  pieceId: string;
  /** Index of the line in the menu (as the server parsed it). */
  line: number;
  /** `menuRev` of the menu text the client read: a changed menu refuses the order. */
  rev: string;
}
export type MenuResultCode =
  | 'gone'
  | 'changed'
  | 'bad_line'
  | 'not_shop'
  | 'outside'
  | 'storey'
  | 'too_far'
  | 'refused'
  | 'hands_full'
  | 'cooldown'
  | 'orderer_cap'
  | 'menu_cap'
  | 'rate_limited'
  | 'internal';
/** The orderer's own answer. On success `item` / `label` say what is now in hand (private to the orderer). */
export interface MenuResultPayload {
  pieceId: string;
  line: number;
  ok: boolean;
  code?: MenuResultCode;
  /** What to show ("You take a Fig cake from Ivy's menu." / "Step inside the shop to order."). */
  text: string;
  item?: 'order_cup' | 'order_parcel';
  label?: string;
}
/** Today's (world-day) accepted orders of one menu, per line of its current menu, to its builder only. No names. */
export interface MenuTallyPayload {
  pieceId: string;
  day: number;
  /** Orders per line of the menu as it stands (index = line). */
  counts: number[];
  /** Every order today, including lines since edited away. */
  total: number;
  /**
   * At most once a minute per menu: "2 orders from your menu" (counts only). `at` (Brief RS): server ms when the
   * note was first sent; a resync after a reconnect may send the same note again, and the client drops an `at` it showed.
   */
  note?: { orders: number; text: string; at?: number };
}

// ---------------------------------------------------------------------------
// Homes (server/src/homes; the rule is shared/src/homes.ts)
// ---------------------------------------------------------------------------

export interface HomeSetPayload {
  /** Any of your pieces of the house (wall, doorway, roof, floor…). */
  pieceId: string;
}
export interface HomePinPayload {
  on: boolean;
}
/** A home as one recipient sees it (`pinned` is filtered per recipient by the server). */
export interface HomeWire {
  profileId: string;
  ownerName: string;
  doorPieceId: string;
  /** The facade name sign's text ('' without one). */
  name: string;
  /** The room's bounding rectangle (wall centre lines). */
  rect: Rect;
  /** Shown on this recipient's map. */
  pinned: boolean;
}
export interface HomesPayload {
  homes: HomeWire[];
}
export type HomeChangedPayload = { home: HomeWire } | { profileId: string; cleared: true };
export interface HomeResultPayload {
  action: 'set' | 'clear' | 'pin';
  ok: boolean;
  reason?: HomeRefusal;
  /** Short human-readable outcome or reason. */
  text?: string;
  /** set: the door piece of the home now. */
  doorPieceId?: string;
}

// ---------------------------------------------------------------------------
// REST
// ---------------------------------------------------------------------------

export const API = {
  health: '/api/health',
  guestSession: '/api/session/guest',
  register: '/api/auth/register',
  login: '/api/auth/login',
  logout: '/api/auth/logout',
  profile: '/api/profile',
  gazette: '/api/gazette',
  /** GET `${API.gazette}/:id` for a single issue. */
  gazetteIssue: '/api/gazette/:id',
  memory: '/api/memory',
  /** GET: persistent collective facts + the active Collective Reality rules (transparency). */
  world: '/api/world',
  /** Admin (Authorization: Bearer $ADMIN_TOKEN). GET reports?limit= */
  adminReports: '/api/admin/reports',
  /** Admin GET sanctions?active=1 ; POST { profileId, kind: 'chat_mute' | 'ban', minutes, reason } */
  adminSanctions: '/api/admin/sanctions',
  /** Admin DELETE a sanction. */
  adminSanction: '/api/admin/sanctions/:id',
  /** Admin POST { profileId | sessionId, reason } — disconnects the player now. */
  adminKick: '/api/admin/kick',
  /** Admin POST { periodStart?, periodEnd? } — compile a Gazette issue now. */
  adminGazetteCompile: '/api/admin/gazette/compile',
  /** Admin GET — players currently online. */
  adminPlayers: '/api/admin/players',
  /** GET (auth): the caller's blocked + muted profiles with names → RelationsResponse. */
  relations: '/api/profile/relations',
  /** Admin GET ?owner=&limit= — placed pieces (newest first) + totals. */
  adminBuildPieces: '/api/admin/build/pieces',
  /** Admin DELETE one piece (anything resting on it goes too). */
  adminBuildPiece: '/api/admin/build/pieces/:id',
  /** Admin DELETE every piece a profile owns. */
  adminBuildProfile: '/api/admin/build/profiles/:profileId',
  /** Admin GET — building stats (counts, timing of collision/validation, event-loop delay). */
  adminBuildStats: '/api/admin/build/stats',
  /** Admin GET ?profile= — cleared bushes / rocks (who cleared what, when). */
  adminBuildNature: '/api/admin/build/nature',
  /** Admin DELETE — restore one cleared bush / rock now. */
  adminBuildNatureOne: '/api/admin/build/nature/:id',
  /** Admin DELETE — restore everything a profile cleared. */
  adminBuildNatureProfile: '/api/admin/build/nature/profiles/:profileId',
  /** Admin GET ?board=&limit= — notices / guest-book entries (incl. removed). */
  adminNotes: '/api/admin/notes',
  /** Admin DELETE one notice / guest-book entry. */
  adminNote: '/api/admin/notes/:id',
  /** Admin GET ?profile= — one profile's letters (inbox), read-only. */
  adminLetters: '/api/admin/letters',
  /** Cycle 08w: GET the weather state and override; POST {weather?, cover?, season?, festive?} sets a
   *  memory-only override (null clears one field, {} clears none, {"reset":true} clears all). */
  adminWeather: '/api/admin/weather',
  /** Brief MO: admin GET — the moderator list (with validity) and the recent moderator audit. */
  adminModerators: '/api/admin/moderators',
  /** Brief PR: POST one performance reading (session required). */
  perfReading: '/api/perf-reading',
  /** Brief PR: admin GET ?since=&limit= readings + medians; admin DELETE wipes them all. */
  adminPerf: '/api/admin/perf',
  /** Brief DW: admin GET — disk, database and table sizes, pruning state (?prune=dry: what would be pruned now). */
  adminDisk: '/api/admin/disk',
  /** Brief DW: admin GET — download a compressed copy of the whole world (PGlite only). */
  adminBackup: '/api/admin/backup',
  /** Brief AR: GET the "On the island today" aggregates (session required). */
  today: '/api/today',
  /** Cycle 12 (Brief AL): GET — the last 14 days of the island's weather as counts (session required, `rest` limit). */
  almanac: '/api/almanac',
} as const;

/** GET API.relations */
export interface RelationsResponse {
  blocked: RelationEntry[];
  muted: RelationEntry[];
}

/** All REST errors use this body with an appropriate HTTP status. */
export interface ApiError {
  error: { code: ErrorCode; message: string };
}

export interface HealthResponse {
  ok: true;
  version: string;
  uptimeSeconds: number;
  rooms: number;
  players: number;
  serverTime: number;
  /** Brief VR: the client build this server serves (client/dist/build-id.txt or BUILD_ID); 'dev' when unknown. */
  buildId?: string;
}

/** POST guestSession. Creates (or refreshes, if token given) a guest profile. */
export interface GuestSessionRequest {
  name?: string;
  appearance?: Appearance;
  /** Existing guest token to resume. */
  token?: string;
}
export interface SessionResponse {
  /** Bearer token for REST (Authorization: Bearer) and JoinOptions.token. */
  token: string;
  profile: ProfileSummary;
}

/** POST register. Optionally upgrades the guest identified by guestToken (keeps discoveries/history). */
export interface RegisterRequest {
  username: string;
  password: string;
  displayName: string;
  guestToken?: string;
}
export interface LoginRequest {
  username: string;
  password: string;
}
export type AuthResponse = SessionResponse;

/** GET profile (auth). */
export interface ProfileResponse {
  profile: ProfileSummary;
}
/** PUT profile (auth). */
export interface SaveProfileRequest {
  name?: string;
  appearance?: Appearance;
}

/** GET gazette?limit=&before= */
export interface GazetteListQuery {
  limit?: number;
  /** Issue id cursor. */
  before?: string;
}
export interface GazetteListResponse {
  issues: GazetteIssue[];
  nextCursor: string | null;
}
export interface GazetteIssueResponse {
  issue: GazetteIssue;
}

/** GET memory?limit=&before=&kind=&locationId=&profileId= */
export interface MemoryListQuery {
  limit?: number;
  before?: string;
  kind?: WorldEventKind;
  locationId?: LocationId;
  profileId?: string;
}
export interface MemoryListResponse {
  events: WorldEvent[];
  nextCursor: string | null;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function isAnimState(v: unknown): v is AnimState {
  return typeof v === 'string' && (ANIM_STATES as readonly string[]).includes(v);
}
export function isLocomotionAnim(v: unknown): v is LocomotionAnim {
  return typeof v === 'string' && (LOCOMOTION_ANIMS as readonly string[]).includes(v);
}
export function isEmote(v: unknown): v is EmoteId {
  return typeof v === 'string' && (EMOTES as readonly string[]).includes(v);
}
export function isReaction(v: unknown): v is ReactionEmoji {
  return typeof v === 'string' && (REACTIONS as readonly string[]).includes(v);
}

/** Extract @mentions (by display name, spaces allowed via @"Mossy Heron" or @Mossy_Heron). */
export function extractMentions(text: string): string[] {
  const out = new Set<string>();
  const re = /@"([^"]{2,20})"|@([\p{L}\p{N}._'-]{2,20})/gu;
  for (const m of text.matchAll(re)) {
    const name = (m[1] ?? m[2] ?? '').replace(/_/g, ' ').trim().toLowerCase();
    if (name) out.add(name);
  }
  return [...out];
}

// ---------------------------------------------------------------------------
// Letters, stage 1 (server/src/letters): private letters from the Post House
// writing desk to someone you may reach, read at your pigeonhole. No read
// receipts, no delivery or online signal: a sender only ever hears "Posted."
// or a refusal, and every refusal about the recipient is the same text.
// ---------------------------------------------------------------------------

export const LETTER_MAX_LENGTH = 400;
/** The one answer for every undeliverable case (no route, switched off, blocked either way, banned, unknown). */
export const LETTER_UNDELIVERABLE_TEXT = 'This letter can’t be delivered.';
export const LETTER_POSTED_TEXT = 'Posted.';

export interface LetterSendPayload {
  /** Recipient profile id (from S2C.letterRecipients). */
  to: string;
  text: string;
}
export interface LetterIdPayload {
  id: string;
}
export interface LetterReportPayload {
  id: string;
  reason?: ReportReason;
  details?: string;
}
export interface LettersReceivePayload {
  on: boolean;
}
export interface LetterWire {
  id: string;
  fromProfileId: string;
  fromName: string;
  text: string;
  ts: number;
  /** Already seen at the pigeonhole before this listing. */
  read: boolean;
}
export interface LettersPayload {
  letters: LetterWire[];
}
/** Why you may write to someone: their pinned home, they wrote to you, they are in the Post House with you. */
export type LetterRoute = 'home' | 'reply' | 'here';
export interface LetterRecipient {
  profileId: string;
  name: string;
  routes: LetterRoute[];
}
export interface LetterRecipientsPayload {
  recipients: LetterRecipient[];
}
export interface LettersWaitingPayload {
  /** Unread letters in your pigeonhole. */
  count: number;
  /** Your receive switch. */
  receiving: boolean;
}
export interface LetterResultPayload {
  action: 'send' | 'delete' | 'report' | 'receive';
  ok: boolean;
  text: string;
}

// ---------------------------------------------------------------------------
// Things by your home's door (cycle 04, Brief HD; server/src/homes/door.ts):
// a letterbox only the owner opens and a guest book visitors sign, both just
// inside the doorway (shared/src/homes.ts doorSpots), plus two more ways to
// post a letter: from someone's player card and as a reply.
// ---------------------------------------------------------------------------

/**
 * C2S.letterSend with a route other than the Post House desk. `card`: from a
 * player card, to someone in the same room instance within chat proximity
 * (server positions). `reply`: to someone whose letter is in your pigeonhole,
 * from the pigeonholes, the desk or your own letterbox.
 */
export interface LetterSendViaPayload extends LetterSendPayload {
  via?: 'card' | 'reply';
}
/** The one answer to every blocked signer (either way). */
export const HOME_BOOK_REFUSED_TEXT = 'You can’t sign this book.';
export const HOME_BOOK_MAX_LENGTH = 120;
/** C2S.interact on "hb:<profileId>" (and "hl:<profileId>"): `action` open (default) | sign | remove | report | close. */
export interface HomeDoorInteractPayload extends InteractPayload {
  action?: 'open' | 'sign' | 'remove' | 'report' | 'close';
  /** sign: the line (≤ HOME_BOOK_MAX_LENGTH characters). */
  text?: string;
  /** remove / report: the entry. */
  entryId?: string;
}
export interface HomeBookEntryWire {
  id: string;
  authorProfileId: string;
  authorName: string;
  text: string;
  ts: number;
}
export interface HomeBookPayload {
  /** The home owner's profile id. */
  owner: string;
  /** Oldest first, filtered for this viewer (nobody in a block relation with them). */
  entries: HomeBookEntryWire[];
  /** This viewer signed this book today (world day). */
  signedToday: boolean;
  /** The home was cleared: the book is gone. */
  closed?: boolean;
}
export interface HomeBookResultPayload {
  owner: string;
  action: 'sign' | 'remove' | 'report';
  ok: boolean;
  text: string;
}

// ---------------------------------------------------------------------------
// Help build my home, stage 1 (server/src/homes/helpers.ts; the rules are shared/src/helpers.ts)
// ---------------------------------------------------------------------------

/**
 * C2S.homeHelper. `invite` a nearby player (`target`: their sessionId; same room instance, within chat
 * proximity by server positions); `accept` / `decline` an invitation (`profileId`: the owner);
 * `uninvite` one of your helpers (`profileId`: the helper); `leave` a home you help with (`profileId`:
 * the owner); `list` asks for S2C.homeHelpers again.
 */
export interface HomeHelperPayload {
  action: 'invite' | 'accept' | 'decline' | 'uninvite' | 'leave' | 'list';
  target?: string;
  profileId?: string;
}
export type HomeHelperRefusal = 'rate_limited' | 'bad_request' | 'no_home' | 'not_nearby' | 'cap' | 'already' | 'not_found' | 'expired' | 'banned' | 'self' | 'internal';
export interface HomeHelperEntry {
  profileId: string;
  name: string;
  /** Invited (waiting for an answer) or helping (accepted). */
  status: 'invited' | 'helping';
  invitedAt: number;
  /** Invitations only: when it runs out unanswered. */
  expiresAt?: number;
}
export interface HomeHelpingEntry {
  ownerId: string;
  ownerName: string;
}
export interface HomeHelperInvite {
  ownerId: string;
  ownerName: string;
  invitedAt: number;
  expiresAt: number;
}
/** Your side of every helper relation (sent only to your own sessions). */
export interface HomeHelpersPayload {
  /** As a home owner: your helpers and invitations out. */
  helpers: HomeHelperEntry[];
  /** As a helper: the homes you help with (accepted). */
  helping: HomeHelpingEntry[];
  /** Invitations waiting for your answer. */
  invites: HomeHelperInvite[];
  /** Helpers one home may have. */
  max: number;
}
export interface HomeHelperResultPayload {
  action: HomeHelperPayload['action'];
  ok: boolean;
  reason?: HomeHelperRefusal;
  text: string;
}

// ---------------------------------------------------------------------------
// Brief SD: the Seed House garden (server/src/garden). Never in any frame: a planter id, a waterer id,
// a count of waterers, or a time of watering (R14).
// ---------------------------------------------------------------------------

export type GardenFlowerKind = 'snowdrop' | 'crocus' | 'daffodil' | 'tulip' | 'sunflower' | 'aster';
export type GardenStage = 'seed' | 'sprout' | 'bud' | 'flower';
export interface GardenTakePayload {
  reqId: number;
}
export interface GardenPlotPayload {
  reqId: number;
  plotId: string;
}
export interface GardenPlotView {
  /** 'garden_plot_1' … 'garden_plot_6' (the station ids). */
  id: string;
  /** null = empty. */
  stage: GardenStage | null;
  kind: GardenFlowerKind | null;
  /** Only in the copy sent to the planter: this one is yours. Never sent to anyone else. */
  mine?: true;
  /** Only in the copy sent to a player who watered it this garden day. */
  wateredByMe?: true;
}
export interface GardenPayload {
  /** GARDEN_ENABLED. */
  enabled: boolean;
  /** Only plots that are in service (R7 start-up skip). */
  plots: GardenPlotView[];
  /** The packet this player holds (taken, not yet planted), else null. */
  packet: GardenFlowerKind | null;
  /** May this player take a packet now (server's garden day). */
  canTake: boolean;
}
export type GardenError =
  | 'rate_limited'
  | 'too_far'
  | 'paused'
  | 'banned'
  | 'bad_request'
  | 'not_found'
  | 'already_taken'
  | 'no_packet'
  | 'already_planted'
  | 'plot_taken'
  | 'plot_empty'
  | 'already_watered';
export interface GardenResultPayload {
  reqId: number;
  action: 'take' | 'plant' | 'water';
  ok: boolean;
  error?: GardenError;
  text?: string;
}

// ---------------------------------------------------------------------------
// Cycle 12 (Brief AL): the island almanac (GET API.almanac). Counts only: no id, name or address.
// ---------------------------------------------------------------------------
export interface AlmanacDay {
  /** 'YYYY-MM-DD' (UTC). */
  date: string;
  /** Hours of model snow, one decimal; forced and off hours excluded. */
  snowHours: number;
  rainHours: number;
  /** 0..1, two decimals, over unforced, weather-on samples. */
  maxCover: number;
  /** Snowman pieces placed that day (a count; melts are not subtracted). */
  snowmen: number;
  /** Hours an operator forced the weather or cover ("set by the keeper"). */
  forcedHours: number;
  /** Hours the weather model was switched off. */
  offHours: number;
  /** A finished day as first computed (almanac:days), not recomputed. */
  stored: boolean;
}
export interface AlmanacResponse {
  /** WEATHER_ENABLED now. */
  enabled: boolean;
  /** ms: the first boot with AL; no day before it is ever shown. */
  since: number;
  /** Date of the first unforced snow sample since `since` in this winter. */
  firstSnow: string | null;
  /** Oldest first, at most 14, none before `since`. */
  days: AlmanacDay[];
}
