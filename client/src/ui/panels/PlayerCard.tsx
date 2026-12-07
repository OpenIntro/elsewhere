/**
 * Player card: public profile + contextual actions (wave, dance together,
 * greet, whisper, write a letter (the card route: same room, nearby), mute,
 * block with confirmation, report with reason + note). Brief MO: for a moderator session, a Moderator row
 * (mute, remove from the island, stop building, ban, remove their pieces), every action on two taps; the
 * server checks every action, the row is only shown from S2C.modStatus.
 */
import { useEffect, useId, useState } from 'react';
import { LOCATIONS, MOD_DURATIONS, MOD_REASON_MAX, type ModSanctionKind, type ReportReason } from '@elsewhere/shared';
import { CharacterPreview } from '../../characters/index.js';
import { actions } from '../../net/index.js';
import { CONFIRM_IDLE, confirmStep, isArmed, modActions, useModStore, type ConfirmState } from '../../net/moderation.js';
import { pieces } from '../../build/store.js';
import { useGameStore } from '../../state/gameStore.js';
import { useUiStore } from '../../state/uiStore.js';
import { useChatUi, useSocialUi } from '../localState.js';
import { Icon, type IconName } from '../icons.js';
import { Sheet, Spinner } from '../primitives.js';
import { LetterComposer } from './LettersPanel.js';
import { formatMonthYear } from '../lib/format.js';
import { useTicker } from '../hooks.js';
import { snowActions, snowPlayPossible, snowTargets, useSnowStore } from '../../net/snowplay.js';
import { useWeatherStore } from '../../net/weather.js';

export const REPORT_REASONS: Record<ReportReason, string> = {
  harassment: 'Harassment or bullying',
  spam: 'Spam or flooding',
  inappropriate_name: 'Inappropriate name',
  inappropriate_content: 'Inappropriate messages',
  cheating: 'Cheating or exploiting',
  other: 'Something else',
};
const DETAILS_MAX = 300;

function Action({ icon, label, onClick, tone, pressed, testId }: { icon: IconName; label: string; onClick(): void; tone?: 'danger'; pressed?: boolean; testId?: string }) {
  return (
    <button type="button" className={`action${tone ? ` action--${tone}` : ''}${pressed ? ' is-on' : ''}`} onClick={onClick} aria-pressed={pressed} data-testid={testId}>
      <Icon name={icon} size={20} />
      <span>{label}</span>
    </button>
  );
}

function ReportForm({ sessionId, profileId, name, onBack }: { sessionId: string; profileId: string; name: string; onBack(): void }) {
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [details, setDetails] = useState('');
  const status = useSocialUi((s) => s.reports[profileId] ?? 'idle');
  const setReport = useSocialUi((s) => s.setReport);
  const id = useId();

  useEffect(() => {
    if (status !== 'sending') return;
    const t = setTimeout(() => {
      if (useSocialUi.getState().reports[profileId] === 'sending') setReport(profileId, 'error');
    }, 8000);
    return () => clearTimeout(t);
  }, [status, profileId, setReport]);

  if (status === 'sent')
    return (
      <div className="report-done" role="status" data-testid="report-sent">
        <Icon name="check" size={26} />
        <p>
          <strong>Report received.</strong> Thank you for looking out for the island. You can also block {name} so you won’t see each other.
        </p>
        <button type="button" className="btn btn--ghost btn--sm" onClick={onBack}>
          Back
        </button>
      </div>
    );

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason) return;
    // Attach the reported player's recent messages as context (ids only).
    const messageIds = useUiStore
      .getState()
      .chatLog.filter((m) => m.fromProfileId === profileId)
      .slice(-5)
      .map((m) => m.id);
    setReport(profileId, 'sending');
    actions.report(sessionId, reason, details.trim().slice(0, DETAILS_MAX) || undefined, messageIds);
  };

  return (
    <form className="report" onSubmit={submit} data-testid="report-form">
      <fieldset className="report__reasons">
        <legend className="field__label">What’s happening?</legend>
        {(Object.keys(REPORT_REASONS) as ReportReason[]).map((r) => (
          <label key={r} className={`radio${reason === r ? ' is-on' : ''}`}>
            <input type="radio" name={`${id}-r`} value={r} checked={reason === r} onChange={() => setReason(r)} />
            <span>{REPORT_REASONS[r]}</span>
          </label>
        ))}
      </fieldset>
      <div className="field">
        <label className="field__label" htmlFor={`${id}-d`}>
          Anything else? <span className="muted">(optional)</span>
        </label>
        <textarea id={`${id}-d`} className="input input--area" rows={3} maxLength={DETAILS_MAX} value={details} onChange={(e) => setDetails(e.target.value)} />
        <small className="field__hint">Their recent messages are included for context.</small>
      </div>
      {status === 'unavailable' ? (
        <p className="form-error" role="alert">
          Reporting isn’t connected on this server yet. Blocking still keeps them away from you.
        </p>
      ) : status === 'error' ? (
        <p className="form-error" role="alert">
          We didn’t hear back from the server. Try again in a moment.
        </p>
      ) : null}
      <div className="confirm__row">
        <button type="button" className="btn btn--quiet btn--sm" onClick={onBack}>
          Cancel
        </button>
        <button type="submit" className="btn btn--danger btn--sm" disabled={!reason || status === 'sending'} data-testid="report-submit">
          {status === 'sending' ? <Spinner /> : 'Send report'}
        </button>
      </div>
    </form>
  );
}

const MOD_DURATION_LABEL = (m: number | null) => (m === null ? 'For good' : m >= 1440 ? (m === 1440 ? '24 h' : `${m / 1440} days`) : `${m / 60} h`);

/** Brief MO: two-tap button (the first tap arms it, the second within a few seconds acts). */
function useTwoTap(): { armed(key: string): boolean; tap(key: string, run: () => void): void } {
  const [c, setC] = useState<ConfirmState>(CONFIRM_IDLE);
  const [, force] = useState(0);
  useEffect(() => {
    if (!c.armed) return;
    const t = setTimeout(() => force((n) => n + 1), 6100);
    return () => clearTimeout(t);
  }, [c]);
  return {
    armed: (key) => isArmed(c, key, Date.now()),
    tap: (key, run) => {
      const r = confirmStep(c, { type: 'tap', key, now: Date.now() });
      setC(r.state);
      if (r.fire) run();
    },
  };
}

/** Brief MO: the Moderator row on someone else's card (moderator sessions only). */
function ModeratorRow({ profileId, name, onReason }: { profileId: string; name: string; onReason(kind: 'ban' | 'build_ban'): void }) {
  const two = useTwoTap();
  useBuildVersion();
  const count = pieces.index.countFor(profileId);
  const btn = (key: string, label: string, run: () => void, tone?: 'danger') => (
    <button type="button" className={`btn btn--sm ${tone === 'danger' ? 'btn--danger' : 'btn--ghost'}${two.armed(key) ? ' is-on' : ''}`} onClick={() => two.tap(key, run)} data-testid={`pc-mod-${key}`} data-armed={two.armed(key) ? 'yes' : undefined}>
      {two.armed(key) ? `Tap again: ${label}` : label}
    </button>
  );
  return (
    <div className="mod-row" role="group" aria-label="Moderator" data-testid="pc-mod">
      <h4 className="subhead">Moderator</h4>
      <div className="mod-row__buttons" style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {btn('mute60', 'Mute 1 h', () => modActions.sanction(profileId, 'chat_mute', 60))}
        {btn('mute1440', 'Mute 24 h', () => modActions.sanction(profileId, 'chat_mute', 1440))}
        {btn('kick', 'Remove from the island', () => modActions.kick(profileId), 'danger')}
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => onReason('build_ban')} data-testid="pc-mod-build">
          Stop building…
        </button>
        <button type="button" className="btn btn--danger btn--sm" onClick={() => onReason('ban')} data-testid="pc-mod-ban">
          Ban…
        </button>
        {count > 0 ? btn('pieces', `Remove their ${count} piece${count === 1 ? '' : 's'}`, () => modActions.removePieces(profileId), 'danger') : null}
      </div>
      <small className="muted">Every action is logged. {name} isn’t told who did it.</small>
    </div>
  );
}

function useBuildVersion(): void {
  const [, force] = useState(0);
  useEffect(() => {
    let v = pieces.version;
    const t = setInterval(() => {
      if (pieces.version !== v) {
        v = pieces.version;
        force((n) => n + 1);
      }
    }, 1000);
    return () => clearInterval(t);
  }, []);
}

/** Brief MO: a ban or a building ban: the duration and a reason (3-200 characters) first, then two taps. */
function ModReasonForm({ profileId, name, kind, onBack }: { profileId: string; name: string; kind: 'ban' | 'build_ban'; onBack(): void }) {
  const options = MOD_DURATIONS[kind];
  const [minutes, setMinutes] = useState<number | null>(options[0] ?? null);
  const [reason, setReason] = useState('');
  const two = useTwoTap();
  const id = useId();
  const ok = reason.trim().length >= 3;
  const verb = kind === 'ban' ? 'Ban' : 'Stop building';
  return (
    <div className="report" data-testid="pc-mod-reason-form" data-kind={kind}>
      <p>
        <strong>
          {verb} {name}
        </strong>
        {kind === 'ban' ? ' — they are disconnected and cannot come back until it ends.' : ' — they can still play and chat.'}
      </p>
      <div className="row-control" role="radiogroup" aria-label="How long">
        {options.map((m) => (
          <button key={String(m)} type="button" className={`btn btn--sm ${minutes === m ? 'btn--primary' : 'btn--ghost'}`} aria-pressed={minutes === m} onClick={() => setMinutes(m)} data-testid={`pc-mod-dur-${m ?? 'forever'}`}>
            {MOD_DURATION_LABEL(m)}
          </button>
        ))}
      </div>
      <div className="field">
        <label className="field__label" htmlFor={`${id}-r`}>
          Reason <span className="muted">(required)</span>
        </label>
        <input id={`${id}-r`} className="input" maxLength={MOD_REASON_MAX} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="pc-mod-reason" />
      </div>
      <div className="confirm__row">
        <button type="button" className="btn btn--quiet btn--sm" onClick={onBack}>
          Cancel
        </button>
        <button
          type="button"
          className="btn btn--danger btn--sm"
          disabled={!ok}
          data-testid="pc-mod-submit"
          data-armed={two.armed(kind) ? 'yes' : undefined}
          onClick={() =>
            two.tap(kind, () => {
              modActions.sanction(profileId, kind as ModSanctionKind, minutes, reason.trim());
              onBack();
            })
          }
        >
          {two.armed(kind) ? `Tap again: ${verb} ${MOD_DURATION_LABEL(minutes).toLowerCase()}` : `${verb} ${MOD_DURATION_LABEL(minutes).toLowerCase()}`}
        </button>
      </div>
    </div>
  );
}

export function PlayerCard({ sessionId, startWithReport = false, onClose }: { sessionId: string; startWithReport?: boolean; onClose(): void }) {
  const player = useGameStore((s) => s.players[sessionId]);
  const myProfile = useGameStore((s) => s.profile);
  const muted = useGameStore((s) => (player ? s.muted.includes(player.profileId) : false));
  const blocked = useGameStore((s) => (player ? s.blocked.includes(player.profileId) : false));
  const [view, setView] = useState<'main' | 'block' | 'report' | 'letter' | 'modBan' | 'modBuild'>(startWithReport ? 'report' : 'main');
  const moderator = useModStore((s) => s.moderator);
  const [lastName, setLastName] = useState(player?.name ?? '');
  const snowOn = useSnowStore((s) => s.on);
  const snowRoster = useSnowStore((s) => s.roster);
  useSnowStore((s) => s.notYetUntil);
  useSnowStore((s) => s.paused);
  useWeatherStore((s) => s.payload);
  useTicker(500);

  useEffect(() => {
    if (player?.name) setLastName(player.name);
  }, [player?.name]);

  if (!player) {
    return (
      <Sheet title={lastName || 'Gone'} eyebrow="Player" icon="user" size="card" onClose={onClose} testId="player-card">
        <p className="muted">{lastName ? `${lastName} has left this world.` : 'This person isn’t here any more.'}</p>
      </Sheet>
    );
  }

  const isMe = player.isLocal;
  // Brief SF: both playing, snow lying, within reach (the server decides the throw).
  const canSnow = !isMe && snowOn && snowRoster.has(sessionId) && snowPlayPossible() && snowTargets().some((t) => t.id === sessionId);
  // The client's pace mirror (shared with the server's limits): "Not yet…" instead of a refusal.
  const snowWait = canSnow && (snowActions.waitMs({ kind: 'player', sessionId }) > 0 || Date.now() < useSnowStore.getState().notYetUntil);
  const place = LOCATIONS.find((l) => l.id === player.location)?.name;
  const whisper = () => {
    const ui = useUiStore.getState();
    useChatUi.getState().openWhisper(sessionId);
    ui.setChatOpen(true);
    useChatUi.getState().requestFocus();
    onClose();
  };

  return (
    <Sheet
      title={player.name}
      eyebrow={isMe ? 'That’s you' : place ? `At ${place}` : 'Out and about'}
      size="card"
      onClose={onClose}
      onBack={view !== 'main' ? () => setView('main') : undefined}
      testId="player-card"
      className="sheet--player"
    >
      {view === 'main' ? (
        <>
          <div className="pcard">
            <div className="pcard__preview" aria-hidden="true">
              <CharacterPreview appearance={player.appearance} anim={player.anim === 'dance' || player.anim === 'wave' || player.anim === 'sit' ? player.anim : 'idle'} spin={0.3} />
            </div>
            <dl className="pcard__facts">
              {isMe && myProfile ? (
                <>
                  <div>
                    <dt>Resident since</dt>
                    <dd>{formatMonthYear(myProfile.firstVisitAt)}</dd>
                  </div>
                  <div>
                    <dt>Discoveries</dt>
                    <dd>{myProfile.discoveries.length}</dd>
                  </div>
                  <div>
                    <dt>Visits</dt>
                    <dd>{myProfile.visits}</dd>
                  </div>
                </>
              ) : (
                <div>
                  <dt>Status</dt>
                  <dd>{player.typing ? 'Typing…' : player.seat ? 'Sitting' : player.anim === 'dance' ? 'Dancing' : 'Here now'}</dd>
                </div>
              )}
            </dl>
          </div>
          {isMe ? (
            <div className="actions">
              <Action icon="wave" label="Wave" onClick={() => actions.emote('wave')} />
              <Action icon="dance" label="Dance" onClick={() => actions.emote('dance')} />
              <Action icon="user" label="Edit look" onClick={() => useUiStore.getState().openPanel({ kind: 'customize' })} />
            </div>
          ) : (
            <>
              <div className="actions">
                <Action icon="wave" label="Wave" onClick={() => actions.emote('wave')} testId="pc-wave" />
                <Action icon="dance" label="Dance together" onClick={() => actions.emote('dance')} />
                <Action icon="smile" label="Greet" onClick={() => actions.reaction('👋', sessionId)} />
                <Action icon="whisper" label="Whisper" onClick={whisper} testId="pc-whisper" />
                <Action icon="mail" label="Write a letter" onClick={() => setView('letter')} testId="pc-letter" />
                {canSnow ? <Action icon="sparkle" label={snowWait ? 'Not yet…' : 'Throw a snowball'} onClick={() => snowActions.throwAt({ kind: 'player', sessionId })} testId="pc-snowball" /> : null}
              </div>
              <div className="actions actions--quiet">
                <Action icon="mute" label={muted ? 'Unmute' : 'Mute'} pressed={muted} onClick={() => (muted ? actions.unmute(sessionId) : actions.mute(sessionId))} />
                <Action icon="block" label={blocked ? 'Unblock' : 'Block'} pressed={blocked} tone="danger" onClick={() => (blocked ? actions.unblock(sessionId) : setView('block'))} />
                <Action icon="flag" label="Report" tone="danger" onClick={() => setView('report')} testId="pc-report" />
              </div>
              {moderator ? <ModeratorRow profileId={player.profileId} name={player.name} onReason={(k) => setView(k === 'ban' ? 'modBan' : 'modBuild')} /> : null}
            </>
          )}
        </>
      ) : (view === 'modBan' || view === 'modBuild') && moderator ? (
        <ModReasonForm profileId={player.profileId} name={player.name} kind={view === 'modBan' ? 'ban' : 'build_ban'} onBack={() => setView('main')} />
      ) : view === 'letter' ? (
        <LetterComposer to={player.profileId} name={player.name} via="card" onDone={() => setView('main')} />
      ) : view === 'block' ? (
        <div className="confirm" role="alertdialog" aria-label={`Block ${player.name}?`}>
          <p>
            <strong>Block {player.name}?</strong> You won’t see each other’s messages or whispers. You can undo this in Settings.
          </p>
          <div className="confirm__row">
            <button type="button" className="btn btn--quiet btn--sm" onClick={() => setView('main')}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn--danger btn--sm"
              data-testid="confirm-block"
              onClick={() => {
                actions.block(sessionId);
                setView('main');
              }}
            >
              Block
            </button>
          </div>
        </div>
      ) : (
        <ReportForm sessionId={sessionId} profileId={player.profileId} name={player.name} onBack={() => setView('main')} />
      )}
    </Sheet>
  );
}
