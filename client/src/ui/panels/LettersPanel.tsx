/**
 * The Post House panels (server/src/letters decides everything):
 *  - the writing desk: who you may write to right now (S2C.letterRecipients),
 *    a private letter of up to 400 characters, and the server's answer —
 *    only ever "Posted." or a refusal (never whether it was read or whether
 *    they are around);
 *  - your pigeonhole: your letters (listing marks them read), each can be
 *    thrown away, reported or answered (Reply: the reply route);
 *  - your home's letterbox (cycle 04): the same letters, by your own door;
 *  - `LetterComposer`: a letter to one person, used by Reply and by the
 *    player card's "Write a letter" (the card route: same room, nearby).
 * All are a paper-toned Sheet that peeks on a phone.
 */
import { useEffect, useId, useMemo, useState } from 'react';
import { C2S, LETTER_MAX_LENGTH, getInteractable, type LetterRecipient, type LetterRoute, type LetterSendViaPayload } from '@elsewhere/shared';
import { relTime } from '../../activities/model.js';
import { net } from '../../net/index.js';
import { letterActions, useLettersStore } from '../../net/letters.js';
import { Icon } from '../icons.js';
import { Empty, Sheet } from '../primitives.js';
import '../letters.css';

const subjectOf = (id: string) => {
  const p = getInteractable(id)?.position;
  return p ? { x: p.x, z: p.z } : null;
};

const ROUTE_LABEL: Record<LetterRoute, string> = { home: 'their home is on your map', reply: 'they wrote to you', here: 'here in the Post House' };
const routeText = (r: LetterRecipient) => r.routes.map((x) => ROUTE_LABEL[x]).join(' · ');

function Result({ action }: { action: 'send' | 'delete' | 'report' }) {
  const r = useLettersStore((s) => s.result);
  if (!r || r.action !== action || Date.now() - r.at > 15_000) return null;
  return (
    <p className={`act-result${r.ok ? '' : ' is-no'}`} role="status" data-testid="letters-result" key={`${r.at}`}>
      {r.ok ? <Icon name="check" size={15} /> : null}
      {r.text}
    </p>
  );
}

export function LetterDeskPanel({ station, onClose }: { station: string; onClose(): void }) {
  const recipients = useLettersStore((s) => s.recipients);
  const result = useLettersStore((s) => s.result);
  const pending = useLettersStore((s) => s.pending > 0);
  const [to, setTo] = useState('');
  const [text, setText] = useState('');
  const id = useId();
  useEffect(() => {
    letterActions.recipients();
  }, []);
  // Keep a valid choice as the list changes (first one by default).
  useEffect(() => {
    if (!recipients) return;
    if (!recipients.some((r) => r.profileId === to)) setTo(recipients[0]?.profileId ?? '');
  }, [recipients, to]);
  useEffect(() => {
    if (result?.action === 'send' && result.ok) setText('');
  }, [result]);
  const length = [...text.trim()].length;
  const chosen = useMemo(() => recipients?.find((r) => r.profileId === to) ?? null, [recipients, to]);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (to && text.trim()) letterActions.send(to, text);
  };
  return (
    <Sheet title="Writing desk" eyebrow="The Post House · a private letter" icon="mail" size="reading" tone="paper" onClose={onClose} testId="panel-letters-desk" peek subject={subjectOf(station)}>
      <div className="notes letters">
        <Result action="send" />
        {recipients === null ? (
          <p className="muted small">Finding paper…</p>
        ) : recipients.length === 0 ? (
          <Empty icon="mail" title="No one to write to yet">
            You can write to someone whose home is on your map, someone who wrote to you, or someone here in the Post House with you.
          </Empty>
        ) : (
          <form className="notes__form" onSubmit={submit}>
            <label htmlFor={`${id}-to`} className="field__label">
              To
            </label>
            <select id={`${id}-to`} className="input letters__to" value={to} onChange={(e) => setTo(e.target.value)} data-testid="letters-recipient">
              {recipients.map((r) => (
                <option key={r.profileId} value={r.profileId}>
                  {r.name || 'Someone'}
                </option>
              ))}
            </select>
            {chosen ? <small className="field__hint">{routeText(chosen)}</small> : null}
            <label htmlFor={`${id}-text`} className="field__label">
              Your letter
            </label>
            <textarea id={`${id}-text`} className="input input--area letters__text" rows={5} maxLength={LETTER_MAX_LENGTH} value={text} onChange={(e) => setText(e.target.value)} placeholder="Dear…" data-testid="letters-input" />
            <div className="notes__row">
              <small className="field__hint">
                Only they can read it, at their pigeonhole. {length}/{LETTER_MAX_LENGTH}
              </small>
              <button type="submit" className="btn btn--primary btn--sm" disabled={!to || !text.trim() || pending} data-testid="letters-send">
                <Icon name="send" size={15} /> Post it
              </button>
            </div>
          </form>
        )}
      </div>
    </Sheet>
  );
}

/** Post a letter by another route than the desk ("card" / "reply"); the server answers with S2C.letterResult as for the desk. */
export function sendLetterVia(to: string, text: string, via: 'card' | 'reply'): boolean {
  const t = text.trim();
  if (!t || !to || [...t].length > LETTER_MAX_LENGTH) return false;
  const payload: LetterSendViaPayload = { to, text: t, via };
  const ok = net.send(C2S.letterSend, payload);
  if (ok) {
    const st = useLettersStore.getState();
    st.set({ pending: st.pending + 1, result: null });
  }
  return ok;
}

/** A short letter to one person (Reply, or a player card). Shows only "Posted." or the server's refusal. */
export function LetterComposer({ to, name, via, onDone }: { to: string; name: string; via: 'card' | 'reply'; onDone?(): void }) {
  const [text, setText] = useState('');
  const [sentAt, setSentAt] = useState(0);
  const result = useLettersStore((s) => s.result);
  const pending = useLettersStore((s) => s.pending > 0);
  const id = useId();
  const mine = result && result.action === 'send' && sentAt > 0 && result.at >= sentAt ? result : null;
  useEffect(() => {
    if (mine?.ok) setText('');
  }, [mine]);
  const length = [...text.trim()].length;
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const at = Date.now();
    if (sendLetterVia(to, text, via)) setSentAt(at);
  };
  return (
    <form className="notes__form letters__compose" onSubmit={submit} data-testid={`letter-compose-${via}`}>
      {mine ? (
        <p className={`act-result${mine.ok ? '' : ' is-no'}`} role="status" data-testid="letters-result">
          {mine.ok ? <Icon name="check" size={15} /> : null}
          {mine.text}
        </p>
      ) : null}
      <label htmlFor={`${id}-text`} className="field__label">
        {via === 'reply' ? `Reply to ${name || 'them'}` : `A letter to ${name || 'them'}`}
      </label>
      <textarea id={`${id}-text`} className="input input--area letters__text" rows={4} maxLength={LETTER_MAX_LENGTH} value={text} onChange={(e) => setText(e.target.value)} placeholder="Dear…" data-testid="letter-compose-input" />
      <div className="notes__row">
        <small className="field__hint">
          Only they can read it. {length}/{LETTER_MAX_LENGTH}
        </small>
        {onDone ? (
          <button type="button" className="btn btn--quiet btn--sm" onClick={onDone}>
            Done
          </button>
        ) : null}
        <button type="submit" className="btn btn--primary btn--sm" disabled={!text.trim() || pending} data-testid="letter-compose-send">
          <Icon name="send" size={15} /> Post it
        </button>
      </div>
    </form>
  );
}

export function PigeonholePanel({ station, onClose }: { station: string; onClose(): void }) {
  return <Inbox mode="pigeonhole" station={station} onClose={onClose} />;
}

/** Your home's letterbox ("hl:<your profile id>"): the same letters as the pigeonholes, read by your own door. */
export function LetterboxPanel({ station, onClose }: { station: string; onClose(): void }) {
  return <Inbox mode="letterbox" station={station} onClose={onClose} />;
}

function Inbox({ mode, station, onClose }: { mode: 'pigeonhole' | 'letterbox'; station: string; onClose(): void }) {
  const inbox = useLettersStore((s) => s.inbox);
  const [reported, setReported] = useState<Record<string, boolean>>({});
  const [replying, setReplying] = useState<string | null>(null);
  useEffect(() => {
    letterActions.list();
  }, []);
  const letters = inbox ? [...inbox].reverse() : null;
  const home = mode === 'letterbox';
  return (
    <Sheet
      title={home ? 'Your letterbox' : 'Your pigeonhole'}
      eyebrow={home ? 'Your home · letters to you' : 'The Post House · letters to you'}
      icon="mail"
      size="reading"
      tone="paper"
      onClose={onClose}
      testId={home ? 'panel-letterbox' : 'panel-letters-slots'}
      peek
      subject={subjectOf(station)}
    >
      <div className="notes letters">
        <Result action="delete" />
        <Result action="report" />
        {letters === null ? (
          <p className="muted small">{home ? 'Opening your letterbox…' : 'Looking in your pigeonhole…'}</p>
        ) : letters.length ? (
          <ul className="notes__list" data-testid="letters-list">
            {letters.map((l) => (
              <li key={l.id} className={`note letter${l.read ? '' : ' is-new'}`} data-letter={l.id}>
                <p className="note__meta letter__from">
                  From {l.fromName || 'someone'}, {relTime(l.ts)}
                  {l.read ? '' : <span className="tag tag--inline letter__new">New</span>}
                </p>
                <p className="note__text letter__text">{l.text}</p>
                <div className="note__actions">
                  <button type="button" className="btn btn--quiet btn--xs" onClick={() => setReplying(replying === l.id ? null : l.id)} data-testid="letter-reply">
                    Reply
                  </button>
                  <button type="button" className="btn btn--quiet btn--xs" onClick={() => letterActions.remove(l.id)} data-testid="letter-delete">
                    Throw away
                  </button>
                  {reported[l.id] ? (
                    <span className="small muted">Reported</span>
                  ) : (
                    <button
                      type="button"
                      className="btn btn--quiet btn--xs"
                      onClick={() => {
                        if (letterActions.report(l.id)) setReported((r) => ({ ...r, [l.id]: true }));
                      }}
                      data-testid="letter-report"
                    >
                      Report
                    </button>
                  )}
                </div>
                {replying === l.id ? <LetterComposer to={l.fromProfileId} name={l.fromName} via="reply" onDone={() => setReplying(null)} /> : null}
              </li>
            ))}
          </ul>
        ) : (
          <Empty icon="mail" title={home ? 'Your letterbox is empty' : 'Nothing in your pigeonhole'}>
            {home ? 'Letters written to you arrive here and at the Post House pigeonholes.' : 'Letters written to you wait here. You can switch letters off in your Home panel.'}
          </Empty>
        )}
      </div>
    </Sheet>
  );
}
