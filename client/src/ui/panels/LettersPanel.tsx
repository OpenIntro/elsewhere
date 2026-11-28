/**
 * The Post House panels (server/src/letters decides everything):
 *  - the writing desk: who you may write to right now (S2C.letterRecipients),
 *    a private letter of up to 400 characters, and the server's answer —
 *    only ever "Posted." or a refusal (never whether it was read or whether
 *    they are around);
 *  - your pigeonhole: your letters (listing marks them read), each can be
 *    thrown away or reported.
 * Both are a paper-toned Sheet that peeks on a phone.
 */
import { useEffect, useId, useMemo, useState } from 'react';
import { LETTER_MAX_LENGTH, getInteractable, type LetterRecipient, type LetterRoute } from '@elsewhere/shared';
import { relTime } from '../../activities/model.js';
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

export function PigeonholePanel({ station, onClose }: { station: string; onClose(): void }) {
  const inbox = useLettersStore((s) => s.inbox);
  const [reported, setReported] = useState<Record<string, boolean>>({});
  useEffect(() => {
    letterActions.list();
  }, []);
  const letters = inbox ? [...inbox].reverse() : null;
  return (
    <Sheet title="Your pigeonhole" eyebrow="The Post House · letters to you" icon="mail" size="reading" tone="paper" onClose={onClose} testId="panel-letters-slots" peek subject={subjectOf(station)}>
      <div className="notes letters">
        <Result action="delete" />
        <Result action="report" />
        {letters === null ? (
          <p className="muted small">Looking in your pigeonhole…</p>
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
              </li>
            ))}
          </ul>
        ) : (
          <Empty icon="mail" title="Nothing in your pigeonhole">
            Letters written to you wait here. You can switch letters off in your Home panel.
          </Empty>
        )}
      </div>
    </Sheet>
  );
}
