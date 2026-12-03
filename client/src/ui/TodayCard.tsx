/**
 * Brief AR (cycle 08): "On the island today" — a small card under the first-visit controls hint, built
 * only from real numbers the server returns (GET API.today). Nothing is invented: when the server has
 * nothing to show the card says "Quiet today. You might be the first." (only when it really is quiet), and
 * when the request fails the card shows nothing at all. DOM only (no canvas, nothing in the world's frame).
 *
 * Also the touch hint's own lines (pure, unit tested) so the text lives next to the card it sits above.
 */
import { useEffect, useState } from 'react';
import { GATHERING_PLACE_NAMES, type TodayResponse } from '@elsewhere/shared';
import { rest } from '../net/rest.js';
import { registerDebugSection } from '../net/index.js';
import { formatWhen } from '../net/gatherings.js';
import { runtime } from '../state/runtime.js';
import './today.css';

/**
 * The touch hint's lines, in order. The ⤒ part only while the jump button shows; no jump line at all when
 * the server has jumping switched off (PLAYER_JUMP=0), since neither a double-tap nor the button jumps then.
 */
export function touchHintLines(jump: 'button' | 'doubleTap' | 'off'): string[] {
  const lines = ['Tap the ground to walk', 'Tap a thing or a person to use it'];
  if (jump !== 'off') lines.push(jump === 'button' ? 'Double-tap or tap ⤒ to jump' : 'Double-tap to jump');
  lines.push('Pinch to zoom');
  return lines;
}

/** The hint (and the card) go with the first walk: the local player has moved this far (m) from where it stood. */
export const FIRST_WALK_M = 1.5;
export function walkedAway(start: { x: number; z: number }, now: { x: number; z: number }, minM = FIRST_WALK_M): boolean {
  return Math.hypot(now.x - start.x, now.z - start.z) >= minM;
}

/** "Quiet today" only when nobody else was seen in the last day, nobody else is here and nothing is planned. */
export function isQuietDay(r: TodayResponse): boolean {
  return r.visitors24h <= 1 && r.onlineNow <= 1 && !r.nextGathering;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export interface TodayLine {
  key: 'people' | 'quiet' | 'gathering' | 'gazette' | 'fountain';
  text: string;
}

/** The card's lines from one real response (pure). `nowMs`/`timeZone` only format the gathering's local time. */
export function todayLines(r: TodayResponse, nowMs: number, opts: { timeZone?: string; locale?: string } = {}): TodayLine[] {
  const out: TodayLine[] = [];
  if (isQuietDay(r)) out.push({ key: 'quiet', text: 'Quiet today. You might be the first.' });
  else out.push({ key: 'people', text: `${plural(r.visitors24h, 'visitor', 'visitors')} in the last day · ${r.onlineNow} here now` });
  if (r.nextGathering) {
    const g = r.nextGathering;
    out.push({ key: 'gathering', text: `Next gathering: ${g.title}, ${GATHERING_PLACE_NAMES[g.place] ?? 'somewhere on the island'}, ${formatWhen(g.startsAt, nowMs, opts)} your time` });
  }
  if (r.latestGazette) out.push({ key: 'gazette', text: `In the Gazette: ${r.latestGazette.title}` });
  if (r.fountainNeeds !== null && r.fountainNeeds > 0) {
    out.push({ key: 'fountain', text: `The fountain is waiting for at least ${plural(r.fountainNeeds, 'more person', 'more people')}` });
  }
  return out;
}

let last: { status: 'idle' | 'loading' | 'ok' | 'error'; data: TodayResponse | null; lines: TodayLine[] } = { status: 'idle', data: null, lines: [] };
registerDebugSection('today', () => ({ status: last.status, data: last.data, lines: last.lines.map((l) => l.text) }));

/** The longest the card waits for your own join before it asks anyway. */
const JOIN_WAIT_MS = 15_000;

export function TodayCard() {
  const [data, setData] = useState<TodayResponse | null>(null);
  useEffect(() => {
    let live = true;
    last = { status: 'loading', data: null, lines: [] };
    const load = () =>
      rest.today().then(
        (r) => {
          last = { status: 'ok', data: r, lines: todayLines(r, Date.now()) };
          if (live) setData(r);
        },
        () => {
          last = { status: 'error', data: null, lines: [] };
        },
      );
    // Asked once you are in the world, so "here now" counts you (at most JOIN_WAIT_MS of waiting).
    const t0 = Date.now();
    const wait = window.setInterval(() => {
      if (!live) return;
      if (runtime.localPlayer.ready || Date.now() - t0 > JOIN_WAIT_MS) {
        window.clearInterval(wait);
        void load();
      }
    }, 200);
    return () => {
      live = false;
      window.clearInterval(wait);
    };
  }, []);
  if (!data) return null;
  const lines = todayLines(data, Date.now());
  return (
    <section className="today" aria-label="On the island today" data-testid="today-card">
      <h3 className="today__title">On the island today</h3>
      <ul className="today__list">
        {lines.map((l) => (
          <li key={l.key} data-line={l.key}>
            {l.text}
          </li>
        ))}
      </ul>
    </section>
  );
}
