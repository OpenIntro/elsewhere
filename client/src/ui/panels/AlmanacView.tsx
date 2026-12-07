/**
 * Cycle 12 (Brief AL): the Gazette's Almanac tab — the last fourteen days of the island's weather as the server
 * tells them (GET API.almanac): hours of snow and rain, the deepest snow cover and the snowmen that went up, one
 * cell per UTC day (14 in a row; two rows of 7 when the panel is under 600 px wide). Hours an operator forced are
 * labelled "set by the keeper" and hours with the weather switched off "weather off": never told as weather. DOM
 * only: nothing is drawn in the 3D view.
 *
 * Fetched when the tab opens, again when the weather message changes (an admin force or reset shows within
 * moments), when a snowman the page had not seen goes up, and every five minutes while open. Counts only; the server decides every number.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { AlmanacDay, AlmanacResponse } from '@elsewhere/shared';
import { rest, RestError } from '../../net/index.js';
import { useWeatherStore } from '../../net/weather.js';
import { pieces, useBuildStore } from '../../build/store.js';
import { Icon, type IconName } from '../icons.js';
import { Spinner } from '../primitives.js';
import './almanac.css';

export const ALMANAC_DAYS_SHOWN = 14;
const REFRESH_MS = 5 * 60_000;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const WEEKDAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] as const;

const parseDate = (date: string) => new Date(`${date}T00:00:00Z`);
/** "2.5 h", "2 h", "0 h". */
export function hoursText(h: number): string {
  return `${Number.isInteger(h) ? h : h.toFixed(1)} h`;
}
/** "2.5", "2", "0" (the cells: the legend says hours). */
export function hoursNumber(h: number): string {
  return Number.isInteger(h) ? String(h) : h.toFixed(1);
}
/** "Mon 7 Dec" (UTC). */
export function shortDay(date: string): string {
  const d = parseDate(date);
  return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}
/** "Monday 7 December" (UTC). */
export function longDay(date: string, withYear = false): string {
  const d = parseDate(date);
  return `${WEEKDAYS_LONG[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS_LONG[d.getUTCMonth()]}${withYear ? ` ${d.getUTCFullYear()}` : ''}`;
}

export interface AlmanacCell {
  date: string;
  weekday: string;
  dayOfMonth: number;
  month: string;
  icon: IconName;
  /** What the icon stands for (its accessible name). */
  look: 'snow' | 'rain' | 'dry' | 'keeper' | 'off' | 'none';
  snow: string;
  rain: string;
  cover: string;
  snowmen: number;
  keeper: boolean;
  off: boolean;
  today: boolean;
  /** One sentence for screen readers and the tooltip. */
  label: string;
}

/** One cell per day (oldest first), as the server sent them. */
export function almanacCells(days: readonly AlmanacDay[]): AlmanacCell[] {
  return days.map((d, i) => {
    const date = parseDate(d.date);
    const weatherHours = 24 - d.forcedHours - d.offHours;
    const look: AlmanacCell['look'] = d.snowHours > 0 ? 'snow' : d.rainHours > 0 ? 'rain' : d.forcedHours > 0 && d.forcedHours >= d.offHours && weatherHours <= 0 ? 'keeper' : d.offHours > 0 && weatherHours <= 0 ? 'off' : 'dry';
    const icon: IconName = look === 'snow' ? 'sparkle' : look === 'rain' ? 'drop' : look === 'keeper' ? 'key' : look === 'off' ? 'block' : 'sun';
    const parts = [`${hoursText(d.snowHours)} of snow`, `${hoursText(d.rainHours)} of rain`, `deepest cover ${Math.round(d.maxCover * 100)}%`, `${d.snowmen} ${d.snowmen === 1 ? 'snowman' : 'snowmen'}`];
    if (d.forcedHours > 0) parts.push(`${hoursText(d.forcedHours)} set by the keeper`);
    if (d.offHours > 0) parts.push(`${hoursText(d.offHours)} weather off`);
    return {
      date: d.date,
      weekday: WEEKDAYS[date.getUTCDay()]!,
      dayOfMonth: date.getUTCDate(),
      month: MONTHS[date.getUTCMonth()]!,
      icon,
      look,
      snow: hoursNumber(d.snowHours),
      rain: hoursNumber(d.rainHours),
      cover: `${Math.round(d.maxCover * 100)}%`,
      snowmen: d.snowmen,
      keeper: d.forcedHours > 0,
      off: d.offHours > 0,
      today: i === days.length - 1,
      label: `${longDay(d.date)}${i === days.length - 1 ? ' (today, so far)' : ''}: ${parts.join(', ')}.`,
    };
  });
}

/** The days in rows of at most 7 (oldest first). Wide panels lay the rows side by side: one row of 14. */
export function almanacWeeks<T>(cells: readonly T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < cells.length; i += 7) out.push(cells.slice(i, i + 7));
  return out;
}

/** The lines under the row: the hours set by the keeper and the hours the weather was off, per day. */
export function almanacNotes(days: readonly AlmanacDay[]): string[] {
  const out: string[] = [];
  for (const d of days) {
    if (d.forcedHours > 0) out.push(`${shortDay(d.date)}: ${hoursText(d.forcedHours)} set by the keeper — not counted as weather.`);
    if (d.offHours > 0) out.push(`${shortDay(d.date)}: ${hoursText(d.offHours)} weather off — nothing counted.`);
  }
  return out;
}

/** Is `t` in a winter (1 November – 15 March, UTC)? */
export function inWinter(t: number): boolean {
  const d = new Date(t);
  const m = d.getUTCMonth();
  return m >= 10 || m < 2 || (m === 2 && d.getUTCDate() <= 15);
}

/** The first-snow line (null outside winter when there is none to tell). */
export function firstSnowLine(r: AlmanacResponse, now: number): string | null {
  if (r.firstSnow) return `First snow of the winter: ${longDay(r.firstSnow)}.`;
  return inWinter(now) ? 'No snow has fallen yet this winter.' : null;
}

/** "The almanac starts on …" while fewer than 14 days exist. */
export function startsLine(r: AlmanacResponse): string | null {
  if (r.days.length >= ALMANAC_DAYS_SHOWN) return null;
  return `The almanac starts on ${longDay(new Date(r.since).toISOString().slice(0, 10), true)}.`;
}

/** What in the weather message can mean an operator changed something (or the model moved on). */
export function weatherKey(p: { forced: boolean; kind: string; intensity: number; snowCover: number; season: string; phase?: string } | null): string | null {
  return p ? [p.forced ? 1 : 0, p.kind, p.intensity, p.snowCover, p.season, p.phase ?? '-'].join('|') : null;
}

type State = { status: 'loading' } | { status: 'error'; unavailable: boolean } | { status: 'ok'; data: AlmanacResponse };

function DayCell({ c }: { c: AlmanacCell }) {
  return (
    <li
      className={`almanac__day${c.today ? ' is-today' : ''}${c.keeper ? ' is-keeper' : ''}${c.off ? ' is-off' : ''}`}
      data-testid="almanac-day"
      data-date={c.date}
      aria-label={c.label}
      title={c.label}
    >
      <span className="almanac__wd">{c.weekday}</span>
      <span className="almanac__dm">
        {c.dayOfMonth} <span className="almanac__mon">{c.month}</span>
      </span>
      <span className={`almanac__icon almanac__icon--${c.look}`} aria-hidden="true">
        <Icon name={c.icon} size={18} />
      </span>
      <span className="almanac__v" data-k="snow">
        {c.snow}
      </span>
      <span className="almanac__v" data-k="rain">
        {c.rain}
      </span>
      <span className="almanac__v" data-k="cover">
        {c.cover}
      </span>
      <span className="almanac__v" data-k="snowmen">
        {c.snowmen}
      </span>
      {c.keeper ? (
        <span className="almanac__tag almanac__tag--keeper" data-testid="almanac-keeper">
          keeper
        </span>
      ) : null}
      {c.off ? <span className="almanac__tag almanac__tag--off">off</span> : null}
    </li>
  );
}

const LEGEND = [
  ['snow', 'Snow h'],
  ['rain', 'Rain h'],
  ['cover', 'Cover'],
  ['snowmen', 'Snowmen'],
] as const;

export function AlmanacBody({ data, now }: { data: AlmanacResponse; now: number }) {
  if (!data.enabled)
    return (
      <div className="paper almanac almanac--state" data-testid="almanac-off">
        <h2 className="masthead__name masthead__name--sm">The Island Almanac</h2>
        <p>The weather is switched off on this server, so the almanac is resting.</p>
      </div>
    );
  const cells = almanacCells(data.days);
  const notes = almanacNotes(data.days);
  const first = firstSnowLine(data, now);
  const starts = startsLine(data);
  return (
    <div className="paper almanac" data-testid="almanac">
      <header className="almanac__head">
        <h2 className="masthead__name masthead__name--sm">The Island Almanac</h2>
        <p className="almanac__lede">The last fourteen days of the island’s weather, in hours (UTC days). Hours the keeper set by hand are never told as weather.</p>
        {first ? (
          <p className="almanac__first" data-testid="almanac-first-snow">
            {first}
          </p>
        ) : null}
      </header>
      {cells.length ? (
        <div className="almanac__rows" data-testid="almanac-row">
          {almanacWeeks(cells).map((week, wi) => (
            <div key={week[0]!.date} className={`almanac__week${wi > 0 ? ' almanac__week--more' : ''}`}>
              <div className="almanac__legend" aria-hidden="true">
                <span className="almanac__wd">&nbsp;</span>
                <span className="almanac__dm">&nbsp;</span>
                <span className="almanac__icon">&nbsp;</span>
                {LEGEND.map(([k, l]) => (
                  <span key={k} className="almanac__v" data-k={k}>
                    {l}
                  </span>
                ))}
              </div>
              <ol className="almanac__days">
                {week.map((c) => (
                  <DayCell key={c.date} c={c} />
                ))}
              </ol>
            </div>
          ))}
        </div>
      ) : null}
      {notes.length ? (
        <ul className="almanac__notes" data-testid="almanac-notes">
          {notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      ) : null}
      {starts ? (
        <p className="almanac__since" data-testid="almanac-since">
          {starts}
        </p>
      ) : null}
      <p className="paper__colophon">Counted from the island’s own weather, every quarter hour; snowmen are counted as they go up.</p>
    </div>
  );
}

export function AlmanacView() {
  const [state, setState] = useState<State>({ status: 'loading' });
  // Refetch when the weather message changes (an operator's force or reset shows at once; `forced` alone may stay
  // true all along, e.g. under FESTIVE_FORCE), and every 5 minutes. The server's answer is cached, so this is cheap.
  const wkey = useWeatherStore((s) => weatherKey(s.payload));
  const load = useCallback((quiet: boolean) => {
    if (!quiet) setState({ status: 'loading' });
    rest
      .almanac()
      .then((data) => setState({ status: 'ok', data }))
      .catch((err: unknown) => {
        if (!quiet) setState({ status: 'error', unavailable: err instanceof RestError && (err.status === 404 || err.status === 501) });
      });
  }, []);
  useEffect(() => load(false), [load]);
  const [seenKey, setSeenKey] = useState(wkey);
  useEffect(() => {
    if (wkey === seenKey) return;
    setSeenKey(wkey);
    load(true);
  }, [wkey, seenKey, load]);
  // A new snowman in the world: the day's count moved (the server counts it; this only asks again).
  const buildVersion = useBuildStore((s) => s.version);
  const snowmen = useRef<Set<string> | null>(null);
  useEffect(() => {
    const now = new Set<string>();
    for (const p of pieces.index.all()) if (p.kind === 'snowman') now.add(p.id);
    const before = snowmen.current;
    snowmen.current = now;
    if (before && [...now].some((id) => !before.has(id))) load(true);
  }, [buildVersion, load]);
  useEffect(() => {
    const id = window.setInterval(() => load(true), REFRESH_MS);
    return () => window.clearInterval(id);
  }, [load]);

  if (state.status === 'loading')
    return (
      <div className="paper almanac almanac--state">
        <Spinner label="Reading the almanac" />
      </div>
    );
  if (state.status === 'error')
    return (
      <div className="paper almanac almanac--state">
        <h2 className="masthead__name masthead__name--sm">The Island Almanac</h2>
        <p>{state.unavailable ? 'The almanac isn’t kept on this server yet.' : 'Couldn’t read the almanac just now.'}</p>
        {!state.unavailable ? (
          <button type="button" className="btn btn--ink btn--sm" onClick={() => load(false)}>
            Try again
          </button>
        ) : null}
      </div>
    );
  return <AlmanacBody data={state.data} now={Date.now()} />;
}
