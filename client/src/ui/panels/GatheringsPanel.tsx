/**
 * Brief GA: the Gazette's "What's on" tab — the gatherings people have planned, in the viewer's own time
 * (never the world clock), "I'll come" / take it back, the poster's own list of who is coming, cancel,
 * report, and the posting form. Everything shown comes from the server's S2C.gatherings list for this
 * player (net/gatherings.ts); counts are real answers, the empty list says so.
 */
import { useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import { CONFIG, GATHERING_PLACES, gatheringWindow, roundGatheringStart, validateGathering, type GatheringPlace, type GatheringWire } from '@elsewhere/shared';
import { useHomesStore } from '../../build/homes.js';
import { cap, defaultStart, formatWhen, fromLocalInputs, gatheringActions, phaseOf, placeLabel, startsIn, toLocalInputs, useGatheringsStore } from '../../net/gatherings.js';
import { useGameStore } from '../../state/gameStore.js';
import { useTicker } from '../hooks.js';
import { Spinner } from '../primitives.js';
import './gatherings.css';

/**
 * Brief MO seam: whether this viewer is a moderator and MO's `removeNote` action. Until MO merges there are
 * no moderators on the client, so the "Remove (moderator)" button never shows; on merge this becomes
 * `{ useIsModerator: () => useModStore((s) => s.moderator), removeNote: (id) => modActions.removeNote(id) }`.
 * The server decides either way (MO's C2S.mod), and GA's refresh carries the removal to everyone.
 */
export const moderatorSeam: { useIsModerator(): boolean; removeNote(id: string): unknown } = {
  useIsModerator: () => false,
  removeNote: () => false,
};

const TOWN_PLACES = GATHERING_PLACES.filter((p) => p !== 'home');
const RESULT_MS = 8000;

function timeZoneName(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  } catch {
    return '';
  }
}

function Result({ forAction }: { forAction?: readonly string[] }) {
  const r = useGatheringsStore((s) => s.result);
  useTicker(2000);
  if (!r || Date.now() - r.at > RESULT_MS || (forAction && !forAction.includes(r.action))) return null;
  return (
    <p className={`whatson__result${r.ok ? ' is-ok' : ' is-no'}`} role="status" data-testid="gathering-result" data-ok={r.ok ? 'yes' : 'no'} data-reason={r.reason ?? ''}>
      {r.text}
    </p>
  );
}

function Gathering({ g, now }: { g: GatheringWire; now: number }) {
  const pending = useGatheringsStore((s) => s.pending > 0);
  const isModerator = moderatorSeam.useIsModerator();
  const [confirm, setConfirm] = useState<null | 'cancel' | 'report' | 'remove'>(null);
  const phase = phaseOf(g, now);
  const where = cap(placeLabel(g, g.postedBy));
  return (
    <li className={`whatson__item${phase === 'live' ? ' is-live' : ''}`} data-testid="gathering" data-id={g.id} data-going={g.going} data-mine={g.mine ? 'yes' : 'no'} data-phase={phase}>
      <p className="whatson__when" data-testid="gathering-when" data-starts={g.startsAt}>
        {phase === 'live' ? <strong>Happening now · until {formatWhen(g.endsAt, now).replace(/^Today, /, '')}</strong> : <span data-testid="gathering-time">{formatWhen(g.startsAt, now)}</span>}
        <span className="whatson__tz"> your time</span>
        {phase === 'upcoming' ? <span className="whatson__in"> · {startsIn(g.startsAt, now)}</span> : null}
      </p>
      <h3 className="whatson__title" data-testid="gathering-title">
        {g.title}
      </h3>
      <p className="whatson__meta">
        {where} · {g.mine ? 'posted by you' : `posted by ${g.postedBy}`}
      </p>
      <p className="whatson__count" data-testid="gathering-count">
        {g.going === 0 ? 'Nobody has said they’ll come yet.' : `${g.going} ${g.going === 1 ? 'person has' : 'people have'} said they’ll come${g.iAmGoing ? ', you included' : ''}.`}
      </p>
      {g.mine && g.goingNames && g.goingNames.length ? (
        <p className="whatson__names" data-testid="gathering-names">
          Coming: {g.goingNames.join(', ')}
        </p>
      ) : null}
      <div className="whatson__actions">
        {g.mine ? null : g.iAmGoing ? (
          <button type="button" className="btn btn--quiet btn--sm" disabled={pending} onClick={() => gatheringActions.unrsvp(g.id)} data-testid="gathering-unrsvp">
            Take it back
          </button>
        ) : (
          <button type="button" className="btn btn--ink btn--sm" disabled={pending} onClick={() => gatheringActions.rsvp(g.id)} data-testid="gathering-rsvp">
            I’ll come
          </button>
        )}
        {confirm ? (
          <>
            <span className="whatson__ask">{confirm === 'cancel' ? 'Cancel it for everyone?' : confirm === 'report' ? 'Report this gathering?' : 'Remove it for everyone?'}</span>
            <button
              type="button"
              className="btn btn--ink btn--sm"
              disabled={pending}
              data-testid={`gathering-${confirm}-yes`}
              onClick={() => {
                if (confirm === 'cancel') gatheringActions.cancel(g.id);
                else if (confirm === 'report') gatheringActions.report(g.id);
                else moderatorSeam.removeNote(g.id);
                setConfirm(null);
              }}
            >
              Yes
            </button>
            <button type="button" className="btn btn--quiet btn--sm" onClick={() => setConfirm(null)}>
              No
            </button>
          </>
        ) : (
          <>
            {g.mine ? (
              <button type="button" className="btn btn--quiet btn--sm" onClick={() => setConfirm('cancel')} data-testid="gathering-cancel">
                Cancel
              </button>
            ) : (
              <button type="button" className="btn btn--quiet btn--sm whatson__report" onClick={() => setConfirm('report')} data-testid="gathering-report">
                Report
              </button>
            )}
            {isModerator && !g.mine ? (
              <button type="button" className="btn btn--quiet btn--sm" onClick={() => setConfirm('remove')} data-testid="gathering-mod-remove">
                Remove (moderator)
              </button>
            ) : null}
          </>
        )}
      </div>
    </li>
  );
}

function PostForm({ onDone }: { onDone(): void }) {
  const id = useId();
  const rules = useGatheringsStore((s) => s.rules);
  const pending = useGatheringsStore((s) => s.pending > 0);
  const result = useGatheringsStore((s) => s.result);
  const myId = useGameStore((s) => s.profile?.profileId);
  const homePinned = useHomesStore((s) => (myId ? !!s.homes[myId]?.pinned : false));
  const first = useMemo(() => toLocalInputs(defaultStart(Date.now(), rules)), [rules]);
  const [title, setTitle] = useState('');
  const [place, setPlace] = useState<GatheringPlace>('town_square');
  const [date, setDate] = useState(first.date);
  const [time, setTime] = useState(first.time);
  const [local, setLocal] = useState<string | null>(null);
  const [sentAt, setSentAt] = useState(0);
  const win = gatheringWindow(Date.now(), { ...CONFIG.gatherings, ...rules });
  useEffect(() => {
    if (result && result.action === 'post' && result.ok && result.at >= sentAt && sentAt) onDone();
  }, [result, sentAt, onDone]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const startsAt = roundGatheringStart(fromLocalInputs(date, time), { ...CONFIG.gatherings, ...rules });
    // A quick local look (the server decides): the same rule, the server's numbers.
    const bad = validateGathering({ title, place, startsAt }, Date.now(), { ...CONFIG.gatherings, ...rules });
    if (bad === 'title') return setLocal(`Give it a short title (up to ${rules.titleMax} letters).`);
    if (bad === 'time') return setLocal(`Pick a time from ${formatWhen(win.earliest, Date.now())} to ${rules.horizonDays} days ahead (your time).`);
    setLocal(null);
    setSentAt(Date.now());
    gatheringActions.post(title, place, startsAt);
  };
  return (
    <form className="whatson__form" onSubmit={submit} data-testid="gathering-form">
      <label htmlFor={`${id}-title`} className="field__label">
        What is it?
      </label>
      <input id={`${id}-title`} className="input" value={title} maxLength={rules.titleMax} onChange={(e) => setTitle(e.target.value)} placeholder="Piano night" autoComplete="off" data-testid="gathering-title-input" />
      <label htmlFor={`${id}-place`} className="field__label">
        Where?
      </label>
      <select id={`${id}-place`} className="input" value={place} onChange={(e) => setPlace(e.target.value as GatheringPlace)} data-testid="gathering-place">
        {TOWN_PLACES.map((p) => (
          <option key={p} value={p}>
            {cap(placeLabel({ place: p }))}
          </option>
        ))}
        {homePinned ? <option value="home">My home</option> : null}
      </select>
      {!homePinned ? <small className="field__hint">Your home can be a place too, once it is on the map.</small> : null}
      <span className="field__label">When? (your time{timeZoneName() ? `, ${timeZoneName()}` : ''})</span>
      <div className="whatson__when-row">
        <input type="date" className="input" aria-label="Date" value={date} min={toLocalInputs(win.earliest).date} max={toLocalInputs(win.latest).date} onChange={(e) => setDate(e.target.value)} data-testid="gathering-date" />
        <input type="time" className="input" aria-label="Time" value={time} step={rules.stepMinutes * 60} onChange={(e) => setTime(e.target.value)} data-testid="gathering-time-input" />
      </div>
      <small className="field__hint">It lasts {rules.durationMinutes >= 60 && rules.durationMinutes % 60 === 0 ? `${rules.durationMinutes / 60} hour${rules.durationMinutes === 60 ? '' : 's'}` : `${rules.durationMinutes} minutes`}. Those who said they’ll come get a note when it starts.</small>
      {local ? (
        <p className="whatson__result is-no" role="status" data-testid="gathering-local">
          {local}
        </p>
      ) : (
        <Result forAction={['post']} />
      )}
      <div className="whatson__form-row">
        <button type="button" className="btn btn--quiet btn--sm" onClick={onDone}>
          Not now
        </button>
        <button type="submit" className="btn btn--ink btn--sm" disabled={pending || !title.trim()} data-testid="gathering-post">
          Post
        </button>
      </div>
    </form>
  );
}

export function GatheringsPanel() {
  const list = useGatheringsStore((s) => s.list);
  const synced = useGatheringsStore((s) => s.synced);
  const paused = useGatheringsStore((s) => s.paused);
  const [posting, setPosting] = useState(false);
  useTicker(20_000);
  useEffect(() => {
    gatheringActions.list();
  }, []);
  const now = Date.now();
  const shown = list.filter((g) => phaseOf(g, now) !== 'over');
  const mine = shown.some((g) => g.mine);
  return (
    <div className="paper whatson" data-testid="whatson">
      <header className="whatson__head">
        <h2 className="masthead__name masthead__name--sm">What’s on</h2>
        <p className="whatson__lede">Gatherings people on the island have planned. Every time is shown in your own time.</p>
      </header>
      {paused ? (
        <p className="whatson__empty" data-testid="whatson-paused">
          Gatherings are paused on this server right now.
        </p>
      ) : !synced ? (
        <div className="whatson__empty">
          <Spinner label="Reading the list" />
        </div>
      ) : shown.length ? (
        <ol className="whatson__list" data-testid="whatson-list">
          {shown.map((g) => (
            <Gathering key={g.id} g={g} now={now} />
          ))}
        </ol>
      ) : (
        <p className="whatson__empty" data-testid="whatson-empty">
          Nothing is planned yet. When someone plans a gathering, it shows up here.
        </p>
      )}
      {paused || !synced ? null : <Result forAction={['rsvp', 'unrsvp', 'cancel', 'report']} />}
      {paused || !synced ? null : posting ? (
        <PostForm onDone={() => setPosting(false)} />
      ) : (
        <div className="whatson__plan">
          <button type="button" className="btn btn--ink btn--sm" onClick={() => setPosting(true)} data-testid="gathering-new">
            Plan a gathering
          </button>
          {mine ? <small className="field__hint">You have one planned. Cancel it to plan another.</small> : null}
        </div>
      )}
    </div>
  );
}
