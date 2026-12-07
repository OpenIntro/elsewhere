/**
 * Brief VR: "A new version is ready".
 *
 * The build id is the entry chunk's file name (`index-B2x9kQ.js`). This page's id is read from the entry module's
 * URL: `main.tsx` passes its own `import.meta.url` (setEntryModuleUrl); the page's entry script tag is the second
 * source. (This module itself may be bundled into a shared chunk, so its own URL is not the build id.) The
 * server's id arrives with every welcome (`WelcomePayload.buildId`, read once from client/dist/index.html at boot).
 * When both are known and differ, the top bar's UpdatePill offers a reload. Nothing here reloads by itself.
 *
 * Safe fallback: if the page's id cannot be read (dev server, tests, a browser whose module URL looks different,
 * or any exception), `pageBuildId()` is null and the pill never shows. Nothing throws.
 *
 * A join refused with `protocol_mismatch` sets `protocolStale` (net/connection.ts stops joining); App renders the
 * "please reload" screen, which still needs a tap.
 */
import { create } from 'zustand';
import { registerDebugSection } from './debug.js';

/** The entry chunk's file name, as Vite names it. Anything else (dev `main.tsx`, test files) is not a build id. */
export const BUILD_ID_RE = /^index-[\w-]+\.js$/;
/** The server's id is compared, never shown or stored; cap it anyway. */
const MAX_ID_LENGTH = 128;

/** Pure: the build id from a module URL (basename of its path), or null when it does not look like one. */
export function buildIdFromUrl(url: unknown): string | null {
  if (typeof url !== 'string' || url === '') return null;
  try {
    const name = new URL(url).pathname.split('/').pop() ?? '';
    return BUILD_ID_RE.test(name) ? name : null;
  } catch {
    return null;
  }
}

let cachedPageId: string | null | undefined;
/** `import.meta.url` of main.tsx, the entry module (set by main.tsx before anything renders). */
let entryModuleUrl: unknown;

/**
 * main.tsx passes its own `import.meta.url`. (This module's URL is not used: the bundler may place this module
 * in a shared chunk such as `store-….js` rather than the entry chunk; main.tsx is always the entry chunk.)
 */
export function setEntryModuleUrl(url: unknown): void {
  entryModuleUrl = url;
  cachedPageId = undefined;
}

/** The page's own entry script tag (`<script type="module" src="/assets/index-….js">`), as an absolute URL. */
function entryScriptUrl(doc: Pick<Document, 'querySelectorAll'> | undefined = typeof document === 'undefined' ? undefined : document): unknown {
  if (!doc) return undefined;
  for (const s of doc.querySelectorAll('script[type="module"][src]')) {
    const src = s.getAttribute('src');
    if (!src) continue;
    const href = new URL(src, 'http://page.invalid/').href;
    if (buildIdFromUrl(href)) return href;
  }
  return undefined;
}

/**
 * Pure: the first source that yields a build id, or null. A source that throws or returns anything unexpected
 * is skipped, so a browser that reports the module URL differently simply gets no pill.
 */
export function resolvePageBuildId(sources: readonly (() => unknown)[]): string | null {
  for (const read of sources) {
    try {
      const id = buildIdFromUrl(read());
      if (id) return id;
    } catch {
      /* unreadable: try the next source */
    }
  }
  return null;
}

/** This page's build id (the entry module's URL, else the entry script tag), or null when unknown: then no pill. */
export function pageBuildId(): string | null {
  if (cachedPageId === undefined) cachedPageId = resolvePageBuildId([() => entryModuleUrl, () => entryScriptUrl()]);
  return cachedPageId;
}

/** Pure: the id the server sent, if it is a usable one. */
export function serverBuildIdFrom(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 && v.length <= MAX_ID_LENGTH ? v : null;
}

/** Pure: does this welcome mean a newer (different) build is on the server? Both ids must be known. */
export function buildDiffers(pageId: string | null, serverId: string | null): boolean {
  return pageId !== null && serverId !== null && pageId !== serverId;
}

export interface UpdateState {
  /** The server's build id when it differs from this page's (null: same build, or either id unknown). */
  serverBuildId: string | null;
  /** The server refused our join with `protocol_mismatch`: this tab can no longer play until it reloads. */
  protocolStale: boolean;
  /** The server build id whose pill the player hid with ✕ (memory only). */
  dismissedId: string | null;
  dismiss(): void;
  /** The pill is asking "Unsent message · Reload anyway" (the top bar makes room for the words on phones). */
  confirming: boolean;
  setConfirming(on: boolean): void;
}

export const useUpdateStore = create<UpdateState>()((set, get) => ({
  serverBuildId: null,
  protocolStale: false,
  dismissedId: null,
  dismiss: () => set({ dismissedId: get().serverBuildId, confirming: false }),
  confirming: false,
  setConfirming: (confirming) => {
    if (get().confirming !== confirming) set({ confirming });
  },
}));

/** Called on every welcome (net/connection.ts). */
export function noteWelcomeBuild(serverId: unknown, pageId: string | null = pageBuildId()): void {
  const id = serverBuildIdFrom(serverId);
  const next = buildDiffers(pageId, id) ? id : null;
  if (useUpdateStore.getState().serverBuildId !== next) useUpdateStore.setState({ serverBuildId: next });
}

/** Called when a join is refused with `protocol_mismatch` (net/connection.ts). */
export function markProtocolStale(): void {
  if (!useUpdateStore.getState().protocolStale) useUpdateStore.setState({ protocolStale: true });
}

/** What the pill needs to know about the rest of the UI. */
export interface PillInputs {
  serverBuildId: string | null;
  dismissedId: string | null;
  protocolStale: boolean;
  connected: boolean;
  /** A panel is open (uiStore.panel). */
  panelOpen: boolean;
  /** A player's context menu is open. */
  playerMenuOpen: boolean;
  /** Chat is open, or a text field has focus. */
  typing: boolean;
  /** Build mode is on (placing, removing or clearing). */
  building: boolean;
}

/** Pure: the show rule (rule 3). Never shows while the player is busy, offline, or already told to reload. */
export function updatePillVisible(i: PillInputs): boolean {
  if (i.serverBuildId === null || i.serverBuildId === i.dismissedId) return false;
  if (i.protocolStale || !i.connected) return false;
  return !i.panelOpen && !i.playerMenuOpen && !i.typing && !i.building;
}

/**
 * Unsent chat text, tracked without touching the chat component: after every input, key, click, submit or
 * focus change inside the chat, the chat field found at that moment is read on the next tick (its value is
 * still readable when the chat has just closed and removed it; the component keeps its draft while closed).
 * A reload would lose it, so the pill and the stale screen say so before reloading.
 */
let chatDraft = '';
let draftTracking = false;
const CHAT_FIELD = '[data-testid="chat-input"]';
export function unsentChatText(): string {
  return chatDraft;
}
/** Pure: the draft a chat field holds ('' when only blanks). */
export function draftOf(field: { value: string } | null | undefined, previous: string): string {
  if (!field) return previous;
  return field.value.trim() ? field.value : '';
}
export function installDraftTracking(doc: Document = document): void {
  if (draftTracking) return;
  draftTracking = true;
  const onEvent = (e: Event) => {
    const t = e.target;
    if (!(t instanceof Element)) return;
    const chat = t.closest('[data-testid="chat"]');
    if (!chat) return;
    const field = t.matches(CHAT_FIELD) ? (t as HTMLInputElement) : chat.querySelector<HTMLInputElement>(CHAT_FIELD);
    setTimeout(() => {
      chatDraft = draftOf(field, chatDraft);
    }, 0);
  };
  for (const type of ['input', 'keyup', 'click', 'submit', 'focusout']) doc.addEventListener(type, onEvent, { capture: true });
}

registerDebugSection('update', () => {
  const s = useUpdateStore.getState();
  // `fromModule`: the id came from main.tsx's import.meta.url (not only from the script tag fallback).
  return { pageBuildId: pageBuildId(), fromModule: buildIdFromUrl(entryModuleUrl) !== null, unsentChars: chatDraft.length, serverBuildId: s.serverBuildId, protocolStale: s.protocolStale, dismissedId: s.dismissedId };
});
