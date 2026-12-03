/**
 * Brief MO: moderating from inside the game, client side. A convenience only: the server decides every
 * action from the session's own profile (MODERATOR_PROFILES, registered, checked per action). `moderator`
 * comes from S2C.modStatus and only shows the UI; a forged flag here gets every action refused.
 *
 * Reports and sanctions arrive only as answers to listReports (to this moderator session) and are dropped
 * on a fresh join and when the Moderation section closes. `snapshot().mod` carries counts only.
 * This client knows no admin token and has no admin route: the moderator path is the player's own session.
 */
import { create } from 'zustand';
import { C2S, S2C, type ModActionPayload, type ModReportWire, type ModResultPayload, type ModSanctionKind, type ModSanctionWire } from '@elsewhere/shared';
import { toasts } from '../ui/toasts.js';
import { net } from './connection.js';
import { registerDebugSection } from './debug.js';

type Inflight = { action: ModActionPayload['action']; id?: string };

export interface ModState {
  moderator: boolean;
  reports: ModReportWire[] | null;
  sanctions: ModSanctionWire[] | null;
  result: (ModResultPayload & { at: number }) | null;
  pending: number;
  /** Sent and not yet answered (oldest first): lets an answer drop the report / sanction it closed. */
  inflight: Inflight[];
}

const initial = (): ModState => ({ moderator: false, reports: null, sanctions: null, result: null, pending: 0, inflight: [] });
export const useModStore = create<ModState>()(() => initial());
const st = () => useModStore.getState();

net.on(S2C.modStatus, (m) => {
  if (m && m.moderator === true) useModStore.setState({ moderator: true });
});
net.on(S2C.modReports, (m) => {
  // Only kept while asked for (the section is open: `reports` is not null, or a list is pending).
  if (!st().moderator) return;
  useModStore.setState({ reports: Array.isArray(m?.reports) ? m.reports : [], sanctions: Array.isArray(m?.sanctions) ? m.sanctions : [] });
});
net.on(S2C.modResult, (r) => applyResult(r));
net.onLifecycle((e) => {
  if (e === 'joined') useModStore.setState(initial());
});

/** Apply one S2C.modResult (exported for tests). */
export function applyResult(r: ModResultPayload): void {
  const s = st();
  const i = s.inflight.findIndex((f) => f.action === r.action);
  const done = i >= 0 ? s.inflight[i] : undefined;
  const inflight = i >= 0 ? [...s.inflight.slice(0, i), ...s.inflight.slice(i + 1)] : s.inflight;
  const patch: Partial<ModState> = { result: { ...r, at: Date.now() }, pending: Math.max(0, s.pending - 1), inflight };
  if (r.ok && done?.id) {
    if (r.action === 'resolveReport' && s.reports) patch.reports = s.reports.filter((x) => x.id !== done.id);
    if (r.action === 'lift' && s.sanctions) patch.sanctions = s.sanctions.filter((x) => x.id !== done.id);
  }
  useModStore.setState(patch);
  // listReports answers quietly (the list is the answer); everything else, and every refusal, is a toast.
  if (r.action !== 'listReports' || !r.ok) toasts.push({ level: r.ok ? 'success' : 'warning', text: r.text, ttlMs: 5000 });
}

/** The Moderation section closed: drop the private lists. */
export function closeModeration(): void {
  useModStore.setState({ reports: null, sanctions: null });
}

function send(payload: ModActionPayload, id?: string): boolean {
  if (!st().moderator) return false;
  const ok = net.send(C2S.mod, payload);
  if (ok) useModStore.setState((s) => ({ pending: s.pending + 1, inflight: [...s.inflight.slice(-19), { action: payload.action, ...(id ? { id } : {}) }] }));
  return ok;
}

export const modActions = {
  sanction: (profileId: string, kind: ModSanctionKind, minutes: number | null, reason = '') => send({ action: 'sanction', profileId, kind, minutes, reason }),
  lift: (sanctionId: string) => send({ action: 'lift', sanctionId }, sanctionId),
  kick: (profileId: string, reason?: string) => send({ action: 'kick', profileId, ...(reason ? { reason } : {}) }),
  removePiece: (pieceId: string) => send({ action: 'removePiece', pieceId }),
  removePieces: (profileId: string) => send({ action: 'removePieces', profileId }),
  removeNote: (noteId: string) => send({ action: 'removeNote', noteId }),
  listReports: () => send({ action: 'listReports' }),
  resolveReport: (reportId: string, note?: string) => send({ action: 'resolveReport', reportId, ...(note ? { note } : {}) }, reportId),
};

/**
 * Two-tap confirmation (pure; unit tested). The first tap on an action arms it; a second tap on the SAME
 * action within `windowMs` fires it; a tap on another action re-arms that one; `cancel` or the window
 * passing disarms.
 */
export interface ConfirmState {
  armed: string | null;
  at: number;
}
export const CONFIRM_WINDOW_MS = 6000;
export const CONFIRM_IDLE: ConfirmState = { armed: null, at: 0 };
export function confirmStep(s: ConfirmState, ev: { type: 'tap'; key: string; now: number } | { type: 'cancel' }, windowMs = CONFIRM_WINDOW_MS): { state: ConfirmState; fire: string | null } {
  if (ev.type === 'cancel') return { state: CONFIRM_IDLE, fire: null };
  if (s.armed === ev.key && ev.now - s.at <= windowMs) return { state: CONFIRM_IDLE, fire: ev.key };
  return { state: { armed: ev.key, at: ev.now }, fire: null };
}
/** True while `key` is armed (inside the window). */
export function isArmed(s: ConfirmState, key: string, now: number, windowMs = CONFIRM_WINDOW_MS): boolean {
  return s.armed === key && now - s.at <= windowMs;
}

/** `snapshot().mod`: counts only, never report text. */
export function modSnapshot(): { moderator: boolean; reports: number | null; sanctions: number | null; pending: number; last: { action: string; ok: boolean; reason?: string } | null } {
  const s = st();
  const r = s.result;
  return { moderator: s.moderator, reports: s.reports ? s.reports.length : null, sanctions: s.sanctions ? s.sanctions.length : null, pending: s.pending, last: r ? { action: r.action, ok: r.ok, ...(r.reason ? { reason: r.reason } : {}) } : null };
}
registerDebugSection('mod', modSnapshot);
