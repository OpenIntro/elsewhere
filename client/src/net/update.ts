/**
 * Brief VR — "Elsewhere was updated".
 *
 *  - The client's build id (`CLIENT_BUILD`, a content hash compiled in by vite.config.ts; 'dev' under `vite`).
 *  - After each fresh join (a new session id: lifecycle 'joined', never 'resumed') the client asks
 *    `/api/health` once for the build the server serves. The first join of this page only records it; on a later
 *    join (the server restarted, e.g. after a deploy) a different id shows the "Elsewhere was updated · Reload"
 *    pill (ui/UpdatePill.tsx). Nothing ever reloads by itself.
 *  - A `protocol_mismatch` refusal (net/connection.ts, first connect or rejoin) sets `outdated`: the full-screen
 *    "Elsewhere was updated" card (ui/OutdatedCard.tsx) and no further join attempts.
 *
 * Read-only debug section: `snapshot().update = { clientBuild, serverBuild, pill, outdated, checks }`.
 */
import { create } from 'zustand';
import { useGameStore } from '../state/gameStore.js';
import { registerDebugSection } from './debug.js';
import { rest } from './rest.js';

/** This page's build id (`typeof` keeps unit tests, where nothing defines it, on 'dev'). */
export const CLIENT_BUILD: string = typeof __BUILD_ID__ === 'string' && __BUILD_ID__ ? __BUILD_ID__ : 'dev';

const BUILD_ID_RE = /^[A-Za-z0-9._-]{1,40}$/;
/** A build id as the server may send it (the same rule as server/src/env.ts readBuildId). */
export function validBuildId(x: unknown): x is string {
  return typeof x === 'string' && BUILD_ID_RE.test(x);
}

export interface UpdateDecisionInput {
  clientBuild: string;
  serverBuild: string | null;
  /** True while the page has joined at most once (its first join only records the server's id). */
  firstJoin: boolean;
  /** The server build the player dismissed the pill for (memory only). */
  dismissedFor: string | null;
  /** In build mode or typing in a text field: the pill waits. */
  busy?: boolean;
}

/** The pill rule (pure). */
export function updateDecision(i: UpdateDecisionInput): boolean {
  if (i.clientBuild === 'dev' || !validBuildId(i.clientBuild)) return false;
  if (!validBuildId(i.serverBuild) || i.serverBuild === 'dev') return false;
  if (i.serverBuild === i.clientBuild) return false;
  if (i.firstJoin) return false;
  if (i.dismissedFor === i.serverBuild) return false;
  return !i.busy;
}

/** What a failed (re)join does next: the outdated card, stop (the "Connection lost · Rejoin" pill), or the usual backoff. */
export type ConnectFailure = 'outdated' | 'stop' | 'backoff';

/**
 * The classification used by `connection.ts` `doConnect`'s catch (pure). `transient` is that file's
 * `isTransient(err)` (network / 5xx / 429 → true; protocol_mismatch, unauthorized, forbidden, banned → false).
 * The same on a first connect and a rejoin; on a first connect 'backoff' means its existing few quick retries and
 * 'stop' its existing error report.
 */
export function classifyConnectError(message: string, transient: boolean): ConnectFailure {
  if (/protocol_mismatch/i.test(message)) return 'outdated';
  return transient ? 'backoff' : 'stop';
}

export interface UpdateState {
  /** The build the server says it serves (last answer), or null before the first answer. */
  serverBuild: string | null;
  /** The pill is wanted (the rule without the build-mode / typing wait). */
  pill: boolean;
  dismissedFor: string | null;
  /** The server refused this page's protocol: the outdated card, no more joins. */
  outdated: boolean;
  /** Fresh joins seen by this page. */
  joins: number;
  /** /api/health build checks answered. */
  checks: number;
  dismiss(): void;
  setOutdated(): void;
}

const pillFor = (s: Pick<UpdateState, 'serverBuild' | 'joins' | 'dismissedFor'>): boolean =>
  updateDecision({ clientBuild: CLIENT_BUILD, serverBuild: s.serverBuild, firstJoin: s.joins <= 1, dismissedFor: s.dismissedFor });

export const useUpdateStore = create<UpdateState>()((set) => ({
  serverBuild: null,
  pill: false,
  dismissedFor: null,
  outdated: false,
  joins: 0,
  checks: 0,
  dismiss: () =>
    set((s) => {
      const next = { ...s, dismissedFor: s.serverBuild };
      return { dismissedFor: s.serverBuild, pill: pillFor(next) };
    }),
  setOutdated: () => set({ outdated: true }),
}));

/**
 * A fresh join happened: count it and ask the server's build once (the `rest` per-IP limit allows a burst of
 * 30). The first join of the page only records the id (`pill` stays false).
 */
export function noteFreshJoin(): Promise<void> {
  const joins = useUpdateStore.getState().joins + 1;
  useUpdateStore.setState({ joins });
  return checkServerBuild(joins);
}

async function checkServerBuild(join: number): Promise<void> {
  let answer: unknown;
  try {
    answer = (await rest.health()).buildId;
  } catch {
    return;
  }
  const s = useUpdateStore.getState();
  // A later join's answer wins.
  if (s.joins !== join) return;
  const serverBuild = validBuildId(answer) ? answer : 'dev';
  const next = { ...s, serverBuild };
  useUpdateStore.setState({ serverBuild, checks: s.checks + 1, pill: pillFor(next) });
}

// A fresh join gives a new session id (lifecycle 'joined'); an automatic reconnection into the same session
// ('resumed') keeps it, and is never checked (same server process).
useGameStore.subscribe((g, prev) => {
  if (!g.sessionId || g.sessionId === prev.sessionId) return;
  void noteFreshJoin();
});

registerDebugSection('update', () => {
  const s = useUpdateStore.getState();
  return { clientBuild: CLIENT_BUILD, serverBuild: s.serverBuild, pill: s.pill, outdated: s.outdated, checks: s.checks };
});
