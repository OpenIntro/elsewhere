/**
 * Brief MN: a menu board's read panel. The menu as it was read when the panel opened (orders name its
 * rev), a line per item with its price (display text: orders are free, there is no money in Elsewhere)
 * and an Order button when the menu stands inside a shop (`menuRoomOf`; the server checks it, and where
 * you stand, again), the answer to your last order, and — for the menu's builder — today's tally per
 * line. Anyone else can report it (the existing piece report path).
 */
import { ITEMS, MENU_FREE_TEXT, MENU_TEXT, PIECES, menuRoomOf, parseMenu } from '@elsewhere/shared';
import { reportPiece } from '../../build/actions.js';
import { pieces, useBuildStore } from '../../build/store.js';
import { menuActions, useMenuStore } from '../../net/menu.js';
import { useGameStore } from '../../state/gameStore.js';
import { Icon, ItemGlyph } from '../icons.js';
import { Sheet } from '../primitives.js';
import './menu.css';

export function MenuPanel({ pieceId, onClose }: { pieceId: string; onClose(): void }) {
  useBuildStore((s) => s.version);
  const open = useMenuStore((s) => s.open);
  const result = useMenuStore((s) => s.result);
  const pending = useMenuStore((s) => s.pending > 0);
  const tally = useMenuStore((s) => s.tallies[pieceId]);
  const me = useGameStore((s) => s.profile?.profileId);
  const piece = pieces.index.get(pieceId);
  const text = open?.pieceId === pieceId ? open.text : piece?.text;
  const menu = text ? parseMenu(text) : null;
  const ownerId = piece?.ownerId;
  const mine = !!me && ownerId === me;
  const shop = piece ? !!menuRoomOf(pieces.index, piece) : false;
  const close = () => {
    menuActions.close();
    onClose();
  };
  const owner = piece?.ownerName || 'Someone';
  const recent = result && result.pieceId === pieceId ? result : null;
  return (
    <Sheet
      title={menu?.title || (piece ? PIECES[piece.kind].name : 'Menu')}
      eyebrow={mine ? 'Your menu' : `${owner}’s menu`}
      size="reading"
      tone="paper"
      onClose={close}
      testId="panel-menu"
      className="sheet--menu"
      peek
      subject={piece ? { x: piece.x, z: piece.z } : null}
      footer={
        <p className="menu-free" data-testid="menu-free">
          {MENU_FREE_TEXT}
        </p>
      }
    >
      <div className="menu" data-testid="menu" data-shop={shop ? 'yes' : 'no'} data-piece={pieceId}>
        {!menu ? (
          <p className="menu__note">{MENU_TEXT.gone}</p>
        ) : (
          <ol className="menu__lines">
            {menu.lines.map((l, i) => (
              <li key={i} className="menu__line" data-testid="menu-line" data-line={i}>
                <span className="menu__item">
                  <ItemGlyph item={ITEMS[l.serving === 'cup' ? 'order_cup' : 'order_parcel']} size={18} />
                  <span data-testid="menu-item">{l.item}</span>
                </span>
                <span className="menu__dots" aria-hidden="true" />
                {l.price ? (
                  <span className="menu__price" data-testid="menu-price">
                    {l.price}
                  </span>
                ) : null}
                {mine && tally ? (
                  <span className="menu__tally" data-testid="menu-tally-line" title="Orders today">
                    ×{tally.counts[i] ?? 0}
                  </span>
                ) : null}
                {shop ? (
                  <button type="button" className="btn btn--primary btn--sm menu__order" disabled={pending} onClick={() => menuActions.order(i)} aria-label={`Order ${l.item}`} data-testid="menu-order">
                    Order
                  </button>
                ) : null}
              </li>
            ))}
          </ol>
        )}
        {!shop && menu ? (
          <p className="menu__note" data-testid="menu-readonly">
            {mine ? MENU_TEXT.putInside : MENU_TEXT.notShop}
          </p>
        ) : null}
        {recent ? (
          <p className={`menu__result${recent.ok ? ' is-ok' : ' is-refused'}`} role="status" data-testid="menu-result" data-ok={recent.ok ? 'yes' : 'no'}>
            {recent.text}
          </p>
        ) : null}
        {mine && tally && menu ? (
          <p className="menu__note" data-testid="menu-tally">
            Today: {menu.lines.map((l, i) => `${l.item} ×${tally.counts[i] ?? 0}`).join(' · ')}
          </p>
        ) : null}
        {!mine && piece ? (
          <button type="button" className="btn btn--ghost btn--sm menu__report" onClick={() => reportPiece(piece.id)} data-testid="menu-report">
            <Icon name="flag" size={14} /> Report this menu
          </button>
        ) : null}
      </div>
    </Sheet>
  );
}
