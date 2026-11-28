/**
 * Letters on the client (server/src/letters decides everything): the unread
 * count and receive switch (S2C.lettersWaiting, own sessions only), the
 * pigeonhole (S2C.letters, answer to letterList at the pigeonholes), who you
 * may write to (S2C.letterRecipients) and the last answer to your own request
 * (S2C.letterResult). Read-only `snapshot().letters = { waiting, inbox: ids }`
 * for tests.
 */
import { create } from 'zustand';
import { C2S, LETTER_MAX_LENGTH, S2C, type LetterRecipient, type LetterReportPayload, type LetterResultPayload, type LetterWire, type ReportReason } from '@elsewhere/shared';
import { net } from './connection.js';
import { registerDebugSection } from './debug.js';

export interface LettersUiState {
  waiting: number;
  receiving: boolean;
  /** Set once the first S2C.lettersWaiting arrived. */
  synced: boolean;
  /** The pigeonhole as last listed (oldest first), or null before the first listing. */
  inbox: LetterWire[] | null;
  recipients: LetterRecipient[] | null;
  result: (LetterResultPayload & { at: number }) | null;
  pending: number;
  set(patch: Partial<LettersUiState>): void;
}

export const useLettersStore = create<LettersUiState>((set) => ({
  waiting: 0,
  receiving: true,
  synced: false,
  inbox: null,
  recipients: null,
  result: null,
  pending: 0,
  set: (patch) => set(patch),
}));

const st = () => useLettersStore.getState();

net.on(S2C.lettersWaiting, ({ count, receiving }) => st().set({ waiting: count, receiving, synced: true }));
net.on(S2C.letters, ({ letters }) => st().set({ inbox: letters }));
net.on(S2C.letterRecipients, ({ recipients }) => st().set({ recipients }));
net.on(S2C.letterResult, (r) => {
  const s = st();
  s.set({ result: { ...r, at: Date.now() }, pending: Math.max(0, s.pending - 1) });
});
net.onLifecycle((e) => {
  if (e === 'joined') st().set({ inbox: null, recipients: null, result: null, pending: 0 });
});

function send(type: typeof C2S.letterSend | typeof C2S.letterDelete | typeof C2S.letterReport | typeof C2S.lettersReceive, payload: object): boolean {
  const ok = net.send(type, payload as never);
  if (ok) st().set({ pending: st().pending + 1, result: null });
  return ok;
}

export const letterActions = {
  send(to: string, text: string): boolean {
    const t = text.trim();
    if (!t || !to || [...t].length > LETTER_MAX_LENGTH) return false;
    return send(C2S.letterSend, { to, text: t });
  },
  list: () => net.send(C2S.letterList, {}),
  recipients: () => net.send(C2S.letterRecipients, {}),
  remove(id: string): boolean {
    const ok = send(C2S.letterDelete, { id });
    if (ok) {
      const s = st();
      if (s.inbox) s.set({ inbox: s.inbox.filter((l) => l.id !== id) });
    }
    return ok;
  },
  report(id: string, reason: ReportReason = 'inappropriate_content'): boolean {
    const p: LetterReportPayload = { id, reason };
    return send(C2S.letterReport, p);
  },
  receive: (on: boolean) => send(C2S.lettersReceive, { on }),
};

registerDebugSection('letters', () => {
  const s = st();
  return { waiting: s.waiting, receiving: s.receiving, synced: s.synced, inbox: s.inbox ? s.inbox.map((l) => l.id) : null, recipients: s.recipients ? s.recipients.map((r) => ({ ...r, routes: [...r.routes] })) : null, result: s.result, pending: s.pending };
});
