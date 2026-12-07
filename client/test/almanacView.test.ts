/**
 * Cycle 12 (Brief AL): the Almanac tab's view — the cells as the server sent them (counts only), the keeper and
 * weather-off labels, the first-snow line, "The almanac starts on …" while fewer than 14 days exist, rows of 7,
 * and the static markup (14 cells, no id or name possible: the response has none).
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { AlmanacDay, AlmanacResponse } from '@elsewhere/shared';
import { AlmanacBody, almanacCells, hoursNumber, weatherKey, almanacNotes, almanacWeeks, firstSnowLine, hoursText, inWinter, longDay, shortDay, startsLine } from '../src/ui/panels/AlmanacView.js';

const day = (date: string, patch: Partial<AlmanacDay> = {}): AlmanacDay => ({ date, snowHours: 0, rainHours: 0, maxCover: 0, snowmen: 0, forcedHours: 0, offHours: 0, stored: true, ...patch });
const DEC7 = Date.UTC(2026, 11, 7, 12);
function fortnight(): AlmanacDay[] {
  const out: AlmanacDay[] = [];
  for (let i = 13; i >= 0; i--) out.push(day(new Date(Date.UTC(2026, 11, 7) - i * 86_400_000).toISOString().slice(0, 10)));
  return out;
}

describe('almanac view helpers', () => {
  it('formats hours, days and weekdays in UTC', () => {
    expect(hoursText(0)).toBe('0 h');
    expect(hoursText(2)).toBe('2 h');
    expect(hoursText(2.5)).toBe('2.5 h');
    expect(hoursNumber(2.5)).toBe('2.5');
    expect(hoursNumber(24)).toBe('24');
    expect(shortDay('2026-12-07')).toBe('Mon 7 Dec');
    expect(longDay('2026-12-07')).toBe('Monday 7 December');
    expect(longDay('2026-11-24', true)).toBe('Tuesday 24 November 2026');
  });

  it('cells carry the server’s numbers and the right look; keeper and off hours are flagged, never told as weather', () => {
    const cells = almanacCells([
      day('2026-12-05', { snowHours: 2.5, maxCover: 0.42, snowmen: 1 }),
      day('2026-12-06', { rainHours: 1 }),
      day('2026-12-07', { forcedHours: 24, stored: false }),
      day('2026-12-08', { offHours: 24 }),
      day('2026-12-09', { forcedHours: 0.3, snowHours: 3 }),
    ]);
    expect(cells.map((c) => [c.weekday, c.look, c.icon, c.snow, c.rain, c.cover, c.snowmen, c.keeper, c.off])).toEqual([
      ['Sat', 'snow', 'sparkle', '2.5', '0', '42%', 1, false, false],
      ['Sun', 'rain', 'drop', '0', '1', '0%', 0, false, false],
      ['Mon', 'keeper', 'key', '0', '0', '0%', 0, true, false],
      ['Tue', 'off', 'block', '0', '0', '0%', 0, false, true],
      ['Wed', 'snow', 'sparkle', '3', '0', '0%', 0, true, false],
    ]);
    expect(cells.map((c) => c.today)).toEqual([false, false, false, false, true]);
    expect(cells[0]!.label).toBe('Saturday 5 December: 2.5 h of snow, 0 h of rain, deepest cover 42%, 1 snowman.');
    expect(cells[4]!.label).toBe('Wednesday 9 December (today, so far): 3 h of snow, 0 h of rain, deepest cover 0%, 0 snowmen, 0.3 h set by the keeper.');
    expect(almanacNotes([day('2026-12-07', { forcedHours: 0.3 }), day('2026-12-08', { offHours: 3, forcedHours: 1 })])).toEqual([
      'Mon 7 Dec: 0.3 h set by the keeper — not counted as weather.',
      'Tue 8 Dec: 1 h set by the keeper — not counted as weather.',
      'Tue 8 Dec: 3 h weather off — nothing counted.',
    ]);
  });

  it('the refetch key moves with an operator force or reset even when `forced` stays true (FESTIVE_FORCE)', () => {
    const p = { forced: true, kind: 'clear', intensity: 0, snowCover: 0.2, season: 'winter', phase: 'deep_winter' };
    expect(weatherKey(null)).toBeNull();
    expect(weatherKey({ ...p, kind: 'snow', intensity: 0.8 })).not.toBe(weatherKey(p));
    expect(weatherKey({ ...p, snowCover: 0.6 })).not.toBe(weatherKey(p));
    expect(weatherKey({ ...p })).toBe(weatherKey(p));
  });

  it('rows of 7; the first-snow line in winter; "The almanac starts on …" while fewer than 14 days exist', () => {
    expect(almanacWeeks([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]).map((w) => w.length)).toEqual([7, 7]);
    expect(almanacWeeks([1, 2, 3]).map((w) => w.length)).toEqual([3]);
    const r = (patch: Partial<AlmanacResponse>): AlmanacResponse => ({ enabled: true, since: Date.UTC(2026, 11, 3, 9), firstSnow: null, days: [day('2026-12-07')], ...patch });
    expect(firstSnowLine(r({ firstSnow: '2026-12-05' }), DEC7)).toBe('First snow of the winter: Saturday 5 December.');
    expect(firstSnowLine(r({}), DEC7)).toBe('No snow has fallen yet this winter.');
    expect(firstSnowLine(r({}), Date.UTC(2027, 6, 1))).toBeNull();
    expect(inWinter(Date.UTC(2027, 2, 15, 23))).toBe(true);
    expect(inWinter(Date.UTC(2027, 2, 16))).toBe(false);
    expect(startsLine(r({}))).toBe('The almanac starts on Thursday 3 December 2026.');
    expect(startsLine(r({ days: fortnight() }))).toBeNull();
  });

  it('markup: 14 cells in two weeks, keeper tag, notes, no "starts" line with a full fortnight; off → a resting note', () => {
    const days = fortnight();
    days[13] = { ...days[13]!, forcedHours: 0.3, snowmen: 1, stored: false };
    days[2] = { ...days[2]!, offHours: 3 };
    const html = renderToStaticMarkup(createElement(AlmanacBody, { data: { enabled: true, since: Date.UTC(2026, 10, 20), firstSnow: '2026-11-28', days }, now: DEC7 }));
    expect(html.match(/data-testid="almanac-day"/g)).toHaveLength(14);
    expect(html.match(/class="almanac__week/g)).toHaveLength(2);
    expect(html).toContain('data-date="2026-12-07"');
    expect(html).toContain('First snow of the winter: Saturday 28 November.');
    expect(html).toContain('Mon 7 Dec: 0.3 h set by the keeper — not counted as weather.');
    expect(html).toContain('weather off — nothing counted.');
    expect(html).toContain('data-testid="almanac-keeper"');
    expect(html).not.toContain('almanac-since');
    const short = renderToStaticMarkup(createElement(AlmanacBody, { data: { enabled: true, since: Date.UTC(2026, 11, 6, 9), firstSnow: null, days: days.slice(12) }, now: DEC7 }));
    expect(short.match(/data-testid="almanac-day"/g)).toHaveLength(2);
    expect(short).toContain('The almanac starts on Sunday 6 December 2026.');
    const off = renderToStaticMarkup(createElement(AlmanacBody, { data: { enabled: false, since: 0, firstSnow: null, days: [] }, now: DEC7 }));
    expect(off).toContain('The weather is switched off on this server, so the almanac is resting.');
    expect(off).not.toContain('almanac-day');
  });
});
