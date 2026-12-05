/**
 * Brief MN: the menu editor — where the sign words input is for a menu piece (placing) and on
 * Edit words (the selection card). A title and 1 to 8 lines, each an item, an optional price (free
 * display text: orders are free, there is no money in Elsewhere) and a serving (a parcel or a cup).
 * It writes the menu's compact JSON (`encodeMenu`); the server parses, checks, filters and re-encodes it.
 */
import { useEffect, useState } from 'react';
import { CONFIG, MENU_FREE_TEXT, encodeMenu, parseMenu, type Menu, type MenuLine } from '@elsewhere/shared';
import '../ui/panels/menu.css';

const C = CONFIG.building.menu;
const blank = (): MenuLine => ({ item: '', price: '', serving: 'parcel' });
const len = (s: string) => [...s].length;
const cap = (s: string, n: number) => [...s].slice(0, n).join('');

/** A draft from stored / typed text (an empty or unreadable one starts with one blank line). */
export function menuDraft(text: string | undefined): Menu {
  const m = text ? parseMenu(text) : null;
  return m && m.lines.length ? m : { title: m?.title ?? '', lines: [blank()] };
}
/** The text to send: lines without an item are left out (the server needs at least one). */
export function menuText(d: Menu): string {
  return encodeMenu({ title: d.title.trim(), lines: d.lines.filter((l) => l.item.trim()).map((l) => ({ item: l.item.trim(), price: l.price.trim(), serving: l.serving })) });
}

export function MenuEditor({ value, onChange, compact = false }: { value: string; onChange(text: string): void; compact?: boolean }) {
  const [d, setD] = useState<Menu>(() => menuDraft(value));
  // Keep the caller's text in step with the draft (placing reads it from the build store).
  useEffect(() => {
    const t = menuText(d);
    if (t !== value) onChange(t);
  }, [d]);
  const setLine = (i: number, patch: Partial<MenuLine>) => setD((cur) => ({ ...cur, lines: cur.lines.map((l, k) => (k === i ? { ...l, ...patch } : l)) }));
  return (
    <div className={`menu-editor${compact ? ' is-compact' : ''}`} data-testid="menu-editor">
      <label className="build-sign">
        <span className="visually-hidden">Menu title</span>
        <input type="text" className="build-sign__input" value={d.title} maxLength={C.titleMax * 2} placeholder="Title (optional)…" onChange={(e) => setD({ ...d, title: cap(e.target.value, C.titleMax) })} data-testid="menu-edit-title" />
        <span className="build-sign__count">{C.titleMax - len(d.title)}</span>
      </label>
      {d.lines.map((l, i) => (
        <div className="menu-editor__row" key={i} data-testid="menu-edit-line" data-line={i}>
          <input type="text" className="build-sign__input menu-editor__item" value={l.item} maxLength={C.itemMax * 2} placeholder={`Item ${i + 1}…`} aria-label={`Item ${i + 1}`} onChange={(e) => setLine(i, { item: cap(e.target.value, C.itemMax) })} data-testid="menu-edit-item" />
          <input type="text" className="build-sign__input menu-editor__price" value={l.price} maxLength={C.priceMax * 2} placeholder="Price" aria-label={`Price ${i + 1} (for show)`} onChange={(e) => setLine(i, { price: cap(e.target.value, C.priceMax) })} data-testid="menu-edit-price" />
          <button
            type="button"
            className={`btn btn--ghost btn--sm menu-editor__serve${l.serving === 'cup' ? ' is-on' : ''}`}
            onClick={() => setLine(i, { serving: l.serving === 'cup' ? 'parcel' : 'cup' })}
            aria-label={`Line ${i + 1} is served ${l.serving === 'cup' ? 'in a cup' : 'as a parcel'} — switch`}
            data-testid="menu-edit-serving"
            data-serving={l.serving}
          >
            {l.serving === 'cup' ? 'Cup' : 'Parcel'}
          </button>
          {d.lines.length > 1 ? (
            <button type="button" className="btn btn--ghost btn--sm menu-editor__del" onClick={() => setD({ ...d, lines: d.lines.filter((_, k) => k !== i) })} aria-label={`Remove line ${i + 1}`} data-testid="menu-edit-remove">
              ✕
            </button>
          ) : null}
        </div>
      ))}
      <div className="menu-editor__actions">
        {d.lines.length < C.maxLines ? (
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => setD({ ...d, lines: [...d.lines, blank()] })} data-testid="menu-edit-add">
            Add a line
          </button>
        ) : null}
        <span className="menu-editor__note">
          {d.lines.length}/{C.maxLines} lines · {MENU_FREE_TEXT.split(' — ')[0]}
        </span>
      </div>
    </div>
  );
}
