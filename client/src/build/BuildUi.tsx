/**
 * Build mode UI (DOM, over the canvas): the Build button for the bottom nav,
 * and while building a glass dock in place of the nav — piece palette with
 * rendered thumbnails, style swatches, sign text, Rotate / Place / Remove /
 * Undo / Done, a status line (green hint or the refusal reason) and a card
 * for the piece picked with the remove tool (Remove if yours, Report if not).
 *
 * Mouse: hover aims the ghost, click places, R rotates, B or Esc finishes.
 * Touch: tap aims the ghost, then the explicit Place button; Rotate / Done buttons.
 *
 * Landscape phones get a slim strip instead (StripDock): the chosen piece as a chip
 * (tap → the palette opens over the strip; choosing a piece closes it), Rotate, Undo,
 * Place, Done, and ··· for Remove / Clear / the storey control / Single · Line · Area / Next /
 * Unstuck. The strip is a camera cover: the rig frames the player in the world above it.
 *
 * Drag to build: the Single · Line · Area toggle (full dock bar; the strip's ··· menu). In Line / Area
 * a press-drag on the ground plans a run of walls / fences or a rectangle of floors / rugs; the status
 * line counts it ("6 walls"), then follows the queue ("placing 4 of 9…", "7 placed, 2 refused").
 * Room (the fourth mode, with its Floors checkbox) drags walls round a rectangle with one doorway; standing
 * in a floorless room of your own, the status line offers "Floor this room".
 * The ··· menu also holds the buildable-land overlay toggle (BuildableOverlay.tsx's BuildOverlayToggle).
 */
import { useEffect, useRef, useState } from 'react';
import { ACTIVITY_KEYS, CONFIG, PALETTE_ORDER, PIECE_CATEGORIES, PIECES, homeLabel, menuReportText, natureItem, parseMenu, refusalText, validateClear, type PieceKind } from '@elsewhere/shared';
import { runtime } from '../state/runtime.js';
import { useGameStore } from '../state/gameStore.js';
import { useIsTouch, useMediaQuery } from '../ui/hooks.js';
import { Icon } from '../ui/icons.js';
import {
  canRepeat,
  clearNature,
  editText,
  enterBuild,
  exitBuild,
  nextSegment,
  placeGhost,
  reportPiece,
  removePiece,
  rotate,
  selectKind,
  selectVariant,
  setAutoStorey,
  setRoofOptions,
  setSignText,
  setDragMode,
  setTool,
  stepStorey,
  toggleBuild,
  undo,
  unstuck,
} from './actions.js';
import { dragShape, roomApplies, type DragMode } from './dragPlan.js';
import { floorRoomNow, setRoomFloors } from './actions.js';
import { STRIP_QUERY, dockEvent, pieces, useBuildStore, variantFor } from './store.js';
import { confirmText, myHolidayPieces, takeDownSeasonal, useTakeDown } from './takeDown.js';
import { homeActions, homeNear, houseOfPiece, insideCount, useHomesStore } from './homes.js';
import './build.css';
import { BuildOverlayToggle } from './BuildableOverlay.js';
import { helperNameOf } from '../ui/panels/HomeHelpers.js';
import { projectData, useActivity } from '../activities/model.js';
import { MenuEditor, menuDraft, menuText } from './MenuEditor.js';
import { CONFIRM_IDLE, confirmStep, isArmed, modActions, useModStore, type ConfirmState } from '../net/moderation.js';
import { useFestive, useSeason, useSnowOnGround, useWeatherStore } from '../net/weather.js';

/**
 * The buildable-land overlay toggle (Brief O, `BuildableOverlay.tsx`): mounted in the ··· menu when that
 * module is in the tree. Looked up with a glob so this file builds with or without it (no mount until then).
 */

function Glyph({ d, size = 20 }: { d: string; size?: number }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}
const HAMMER = 'M13.8 4.6 19.4 10l-2.2 2.2-1.5-1.4-7.9 8.5a1.7 1.7 0 0 1-2.5-2.4l8-8.3-1.5-1.5 2-2.5ZM14 4.4l2.4-.9 3.2 3.1-.8 2.5';
const ROTATE = 'M18.5 9.5A7 7 0 1 0 19 14M19 5v4.5h-4.5';
const UNDO = 'M9 7 5 11l4 4M5.5 11H14a5 5 0 0 1 0 10h-2';
const ERASE = 'M7.5 17.5h11M5.3 14.6l7.9-8.4a1.6 1.6 0 0 1 2.3 0l3 3a1.6 1.6 0 0 1 0 2.3l-5.8 6H8.6l-3.3-2.9Z';
const UP = 'M6 14.5 12 8.5l6 6';
const DOWN = 'M6 9.5l6 6 6-6';
const LEAF_ICON = 'M5 19c0-8 5-13 14-14-1 9-6 14-14 14Zm0 0 7-7';
const NEXT = 'M5 12h11M12 7l5 5-5 5M19 6v12';
const PLACE = 'M12 4.5v11M7.5 11 12 15.5l4.5-4.5M5.5 19.5h13';

/** The Build button in the bottom nav. */
export function BuildNavButton() {
  const on = useBuildStore((s) => s.mode !== 'off');
  return (
    <button type="button" className={`nav__btn nav__btn--build${on ? ' is-on' : ''}`} aria-pressed={on} onClick={() => toggleBuild()} data-testid="nav-build" title="Build (B)">
      <span className="nav__icon">
        <Glyph d={HAMMER} size={22} />
      </span>
      <span className="nav__label">Build</span>
    </button>
  );
}

function StatusLine({ touch }: { touch: boolean }) {
  const mode = useBuildStore((s) => s.mode);
  const ghost = useBuildStore((s) => s.ghost);
  const refusal = useBuildStore((s) => s.refusal);
  const kind = useBuildStore((s) => s.kind);
  const synced = useBuildStore((s) => s.synced);
  const drag = useBuildStore((s) => s.drag);
  const dragHover = useBuildStore((s) => s.dragHover);
  const dragMode = useBuildStore((s) => s.dragMode);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!refusal) return;
    const t = setTimeout(() => tick((n) => n + 1), 3200);
    return () => clearTimeout(t);
  }, [refusal]);
  useEffect(() => {
    if (drag?.phase !== 'done') return;
    const t = setTimeout(() => tick((n) => n + 1), DRAG_RESULT_MS + 200);
    return () => clearTimeout(t);
  }, [drag]);
  const recentRefusal = refusal && Date.now() - refusal.at < 3000 ? refusal.text : null;
  // A drag on screen speaks first: its count / progress / result (a finished one for a few seconds), or
  // the reason of the red cell under the pointer.
  const dragText = mode === 'place' && drag && (drag.phase !== 'done' || Date.now() - drag.at < DRAG_RESULT_MS) ? drag : null;
  let text: string;
  let tone: 'ok' | 'bad' | 'soft' = 'soft';
  if (!synced) text = 'Gathering what others have built…';
  else if (mode === 'place' && dragHover) {
    text = dragHover;
    tone = 'bad';
  } else if (dragText) {
    text = dragText.text;
    tone = dragText.tone;
  } else if (recentRefusal) {
    text = recentRefusal;
    tone = 'bad';
  } else if (mode === 'remove') text = touch ? 'Tap one of your pieces to remove it' : 'Click one of your pieces to remove it';
  else if (!ghost) text = touch ? 'Tap the ground to aim' : 'Point at the ground to aim';
  else if (!ghost.ok) {
    text = ghost.message;
    tone = 'bad';
  } else {
    const lvl = ghost.level > 0 ? ` · storey ${ghost.level + 1}` : '';
    const shape = dragMode === 'room' ? (roomApplies(kind) ? 'room' : null) : dragShape(kind);
    if (shape === 'room') {
      text = touch ? `Drag a rectangle for a room${lvl}, then tap Place · Rotate moves the door` : `Drag for a room${lvl} · R moves the door · click for one`;
    } else if (dragMode !== 'single' && shape) {
      const what = shape === 'run' ? 'a run' : dragMode === 'line' ? 'a row' : 'a rectangle';
      text = touch ? `Drag along the ground for ${what}${lvl}, then tap Place` : `Drag for ${what}${lvl} · click for one · R to turn`;
    } else if (dragMode !== 'single') text = `${touch ? `Tap Place to build the ${PIECES[kind].name.toLowerCase()}` : 'Click to place'}${lvl} · this piece goes one at a time`;
    else text = touch ? `Tap Place to build the ${PIECES[kind].name.toLowerCase()}${lvl}` : `Click to place${lvl} · R to turn · Esc when done`;
    tone = 'ok';
  }
  const natureId = useBuildStore((s) => (s.mode === 'place' && s.ghost && !s.ghost.ok ? s.ghost.natureId : undefined));
  const roomFloor = useBuildStore((s) => (s.mode === 'place' ? s.roomFloor : null));
  const floorOffer = !!roomFloor && synced && !dragText && !dragHover && !(natureId && !recentRefusal);
  if (mode === 'clear' && tone !== 'bad') text = touch ? 'Tap a bush, a small rock or a tree to clear it' : 'Click a bush, a small rock or a tree to clear it';
  return (
    <div className={`build-status build-status--${tone}`} role="status" aria-live="polite" data-testid="build-status" data-tone={tone} data-drag={dragText ? dragText.phase : undefined}>
      <span className="build-status__dot" aria-hidden="true" />
      <span className="build-status__text">{text}</span>
      {natureId && !recentRefusal && !dragText ? (
        <button type="button" className="build-status__act" onClick={() => clearNature(natureId)} data-testid="build-clear-offer">
          {clearLabel(natureItem(natureId)?.kind)}
        </button>
      ) : null}
      {floorOffer ? (
        <button
          type="button"
          className="build-status__act build-status__act--floor"
          onClick={() => floorRoomNow()}
          title={`This room of yours has ${roomFloor.missing} of ${roomFloor.total} floor tiles to go`}
          data-testid="build-floor-room"
          data-missing={roomFloor.missing}
        >
          Floor this room
        </button>
      ) : null}
    </div>
  );
}

function Palette({ onPick }: { onPick?: () => void }) {
  const kind = useBuildStore((s) => s.kind);
  const category = useBuildStore((s) => s.category);
  const query = useBuildStore((s) => s.query);
  const thumbs = useBuildStore((s) => s.thumbs);
  const mode = useBuildStore((s) => s.mode);
  // Brief BL: seasonal pieces follow the server's weather message (before it arrives nothing is hidden or
  // disabled: the server judges). Holiday pieces only in the winter-lights period; the snowman only in
  // winter, and disabled ("Needs snow on the ground") while no snow lies.
  const known = useWeatherStore((s) => s.payload !== null);
  const festive = useFestive();
  const season = useSeason();
  const snow = useSnowOnGround();
  const inSeason = (k: PieceKind) => !known || (PIECES[k].seasonal === 'festive' ? festive : PIECES[k].seasonal === 'snow' ? season === 'winter' : true);
  const noSnow = (k: PieceKind) => known && PIECES[k].seasonal === 'snow' && !snow;
  const q = query.trim().toLowerCase();
  const kinds = PALETTE_ORDER.filter((k) => (!PIECES[k].legacy || (category === 'roof' && !q)) && inSeason(k)).filter((k) =>
    q ? PIECES[k].name.toLowerCase().includes(q) || PIECES[k].hint.toLowerCase().includes(q) || k.replace('_', ' ').includes(q) : PIECES[k].category === category,
  );
  return (
    <div className="build-palette">
      <div className="build-tabs-row">
        <div className="build-tabs" role="tablist" aria-label="Piece groups">
          {PIECE_CATEGORIES.map((c) => (
            <button
              key={c.id}
              type="button"
              role="tab"
              aria-selected={!q && c.id === category}
              className={`build-tab${!q && c.id === category ? ' is-on' : ''}`}
              onClick={() => useBuildStore.getState().set({ category: c.id, query: '' })}
              data-testid={`build-tab-${c.id}`}
            >
              {c.name}
            </button>
          ))}
        </div>
        <label className="build-search">
          <span className="visually-hidden">Find a piece</span>
          <input type="search" className="build-search__input" value={query} placeholder="Find…" onChange={(e) => useBuildStore.getState().set({ query: e.target.value })} data-testid="build-search" />
        </label>
      </div>
      <div className="build-tiles" role="listbox" aria-label="Pieces">
        {kinds.map((k) => {
          const on = mode === 'place' && k === kind;
          const off = noSnow(k);
          return (
            <button key={k} type="button" role="option" aria-selected={on} aria-disabled={off || undefined} className={`build-tile${on ? ' is-on' : ''}${PIECES[k].legacy ? ' is-legacy' : ''}${off ? ' is-disabled' : ''}`} onClick={() => {
                if (off) {
                  useBuildStore.getState().set({ refusal: { text: 'Needs snow on the ground', at: Date.now() } });
                  return;
                }
                selectKind(k);
                onPick?.();
              }}
              title={off ? 'Needs snow on the ground' : PIECES[k].hint} data-testid={`build-piece-${k}`} data-disabled={off ? 'yes' : undefined}>
              <span className="build-tile__img">{thumbs[k] ? <img src={thumbs[k]} alt="" draggable={false} /> : <span className="build-tile__ph" />}</span>
              <span className="build-tile__name">{PIECES[k].name}</span>
              {/* Brief BL: the reason as a small badge over the picture (the tile keeps its height), in full for screen readers and as the tooltip. */}
              {off ? (
                <>
                  <span className="build-tile__badge" aria-hidden="true">Needs snow</span>
                  <span className="visually-hidden" data-testid={`build-piece-hint-${k}`}>Needs snow on the ground</span>
                </>
              ) : null}
            </button>
          );
        })}
        {kinds.length === 0 ? <span className="build-bar__note">Nothing called that.</span> : null}
      </div>
    </div>
  );
}

/** How long a finished drag's result stays in the status line. */
const DRAG_RESULT_MS = 6000;

const DRAG_MODES: readonly { id: DragMode; name: string; hint: string }[] = [
  { id: 'single', name: 'Single', hint: 'One piece at a time; dragging moves the view' },
  { id: 'line', name: 'Line', hint: 'Drag a run of walls or fences (or a row of floors)' },
  { id: 'area', name: 'Area', hint: 'Drag a rectangle of floors or rugs' },
  { id: 'room', name: 'Room', hint: 'Drag a rectangle of walls with a doorway (Rotate moves it); floors when the ground slopes' },
];

/** Does drag mode `m` drag the chosen piece? */
const modeApplies = (m: DragMode, kind: PieceKind) => (m === 'room' ? roomApplies(kind) : dragShape(kind) !== null);

/**
 * Single · Line · Area · Room (+ the Floors checkbox in Room, for the pieces that drag a room). In Line /
 * Area / Room a drag on the ground builds; the view still pans with a right / middle drag or two fingers.
 * Not shown for a piece that only ever goes one at a time (signs, name boards, the roof tool…): every
 * mode would place it singly. `inline` (the desktop dock) puts the Floors checkbox inside the pill, so
 * the bar stays one row with a four-swatch wall in Room mode (1440 x 900).
 */
function DragModeToggle({ inline = false }: { inline?: boolean }) {
  const mode = useBuildStore((s) => s.dragMode);
  const kind = useBuildStore((s) => s.kind);
  const floors = useBuildStore((s) => s.roomFloors);
  const applies = modeApplies(mode === 'single' ? 'line' : mode, kind);
  if (!modeApplies('line', kind) && !modeApplies('room', kind)) return null;
  const floorsBox =
    mode === 'room' && roomApplies(kind) ? (
      <label className="build-roomfloors" title="Floor tiles inside the room even on flat ground (on a slope they always come)">
        <input type="checkbox" checked={floors} onChange={(e) => setRoomFloors(e.target.checked)} data-testid="build-room-floors" />
        <span>Floors</span>
      </label>
    ) : null;
  return (
    <>
      <div className="build-seg build-dragmode" role="group" aria-label="Drag to build" data-testid="build-drag-mode" data-mode={mode} data-applies={applies ? 'yes' : 'no'}>
        {DRAG_MODES.map((m) => (
          <button
            key={m.id}
            type="button"
            className={`build-seg__btn${mode === m.id ? ' is-on' : ''}`}
            aria-pressed={mode === m.id}
            title={m.id !== 'single' && !modeApplies(m.id, kind) ? `${m.hint} — this piece goes one at a time` : m.hint}
            onClick={() => setDragMode(m.id)}
            data-testid={`build-drag-${m.id}`}
          >
            {m.name}
          </button>
        ))}
        {inline ? floorsBox : null}
      </div>
      {inline ? null : floorsBox}
    </>
  );
}

/** Storey control: ▲ / ▼ lock the ghost to a storey (PgUp / PgDn); the label goes back to automatic. */
function StoreyControl() {
  const lock = useBuildStore((s) => s.lockLevel);
  const level = useBuildStore((s) => s.ghost?.level ?? 0);
  // House roofs sit on the walls they cover and ignore the storey lock: the control must not claim one
  // while the roof tool is chosen (the lock itself is kept and shows again for the next piece).
  const roofTool = useBuildStore((s) => s.mode === 'place' && PIECES[s.kind].param === 'roof');
  const locked = lock !== null && !roofTool;
  const shown = locked ? lock : level;
  return (
    <div className="build-storey" role="group" aria-label="Storey" data-testid="build-storey" data-lock={lock === null ? 'auto' : String(lock)} data-roof-tool={roofTool ? '1' : undefined}>
      <button type="button" className="build-storey__btn" onClick={() => stepStorey(1)} aria-label="Up a storey" title="Up a storey (PgUp)" data-testid="build-storey-up">
        <Glyph d={UP} size={16} />
      </button>
      <button
        type="button"
        className={`build-storey__label${locked ? ' is-locked' : ''}`}
        onClick={() => setAutoStorey()}
        title={roofTool ? 'A house roof goes on top of the walls it covers' : lock === null ? 'Storey follows what you point at' : 'Locked — tap for automatic'}
        data-testid="build-storey-label"
      >
        <span className="build-storey__n">{shown === 0 ? 'Ground' : `Storey ${shown + 1}`}</span>
        <span className="build-storey__hint">{roofTool ? 'on walls' : lock === null ? 'auto' : 'locked'}</span>
      </button>
      <button type="button" className="build-storey__btn" onClick={() => stepStorey(-1)} aria-label="Down a storey" title="Down a storey (PgDn)" data-testid="build-storey-down">
        <Glyph d={DOWN} size={16} />
      </button>
    </div>
  );
}

function RoofOptions() {
  const style = useBuildStore((s) => s.roofStyle);
  const pitch = useBuildStore((s) => s.roofPitch);
  return (
    <div className="build-seg" role="group" aria-label="Roof shape">
      {(['gable', 'hip'] as const).map((v) => (
        <button key={v} type="button" className={`build-seg__btn${style === v ? ' is-on' : ''}`} aria-pressed={style === v} onClick={() => setRoofOptions({ style: v })} data-testid={`build-roof-${v}`}>
          {v === 'gable' ? 'Gable' : 'Hip'}
        </button>
      ))}
      <span className="build-seg__gap" />
      {([0, 1] as const).map((v) => (
        <button key={v} type="button" className={`build-seg__btn${pitch === v ? ' is-on' : ''}`} aria-pressed={pitch === v} onClick={() => setRoofOptions({ pitch: v })} data-testid={`build-pitch-${v}`}>
          {v === 0 ? 'Gentle' : 'Steep'}
        </button>
      ))}
    </div>
  );
}

/** Brief GZ: how far the town is with the Workshop project that unlocks a style ("stage n of 3"). */
function useLockText(): (unlockId: string) => string {
  const project = projectData(useActivity(ACTIVITY_KEYS.project));
  return (unlockId) => {
    const stages = Math.max(1, project.stages || 3);
    // The project being made now: its current stage; not reached yet: its first.
    const n = project.projectId === unlockId ? Math.min(project.stage + 1, stages) : 1;
    return `Made at the Workshop — stage ${n} of ${stages}`;
  };
}

function Variants({ kind }: { kind: PieceKind }) {
  useBuildStore((s) => s.variants[kind]);
  const unlocked = useBuildStore((s) => s.unlocked);
  const lockText = useLockText();
  const [why, setWhy] = useState<string | null>(null);
  useEffect(() => setWhy(null), [kind]);
  const cur = variantFor(kind);
  const locked = (v: { unlockedBy?: string }) => !!v.unlockedBy && !unlocked.has(v.unlockedBy);
  return (
    <>
      <div className="build-swatches" role="radiogroup" aria-label="Style">
        {PIECES[kind].variants.map((v) => {
          const off = locked(v);
          const name = off ? `${v.name} — ${lockText(v.unlockedBy!)}` : v.name;
          return (
            <button
              key={v.id}
              type="button"
              role="radio"
              aria-checked={v.id === cur}
              aria-disabled={off || undefined}
              aria-label={name}
              title={name}
              className={`build-swatch${v.id === cur ? ' is-on' : ''}`}
              style={{
                background: `linear-gradient(135deg, ${v.colors.main} 0 58%, ${v.colors.trim} 58% 100%)`,
                ...(off ? { filter: 'grayscale(0.85)', opacity: 0.45, cursor: 'not-allowed', boxShadow: 'inset 0 0 0 1.5px rgba(255, 255, 255, 0.35)' } : {}),
              }}
              onClick={() => (off ? setWhy(lockText(v.unlockedBy!)) : (setWhy(null), selectVariant(kind, v.id)))}
              data-testid={`build-variant-${v.id}`}
              data-locked={off ? 'true' : undefined}
            />
          );
        })}
      </div>
      {why ? (
        <span className="build-bar__note" role="status" data-testid="build-variant-locked">
          {why}
        </span>
      ) : null}
    </>
  );
}

/** Brief MN: a menu piece writes its menu where a sign's words go (the text is the menu's JSON). */
function PlaceMenu() {
  const text = useBuildStore((s) => s.signText);
  return <MenuEditor value={text} onChange={setSignText} />;
}

function SignInput() {
  const text = useBuildStore((s) => s.signText);
  const kind = useBuildStore((s) => s.kind);
  const menu = PIECES[kind].textFormat === 'menu';
  // A menu's JSON never becomes a sign's words when you switch from a menu to a sign.
  useEffect(() => {
    if (!menu && text.startsWith('{') && parseMenu(text)) setSignText('');
  }, [menu, text]);
  if (menu) return <PlaceMenu />;
  const max = PIECES[kind].textMax ?? CONFIG.building.signMaxLength;
  const facade = !!PIECES[kind].mount;
  return (
    <label className="build-sign">
      <span className="visually-hidden">Sign text</span>
      <input
        type="text"
        className="build-sign__input"
        value={text}
        maxLength={max}
        placeholder={facade ? 'Name of your building…' : 'Words for your sign…'}
        onChange={(e) => setSignText(e.target.value)}
        data-testid="build-sign-text"
      />
      <span className="build-sign__count">{max - [...text].length}</span>
    </label>
  );
}

function SelectionCard() {
  const selected = useBuildStore((s) => s.selected);
  const editing = useBuildStore((s) => s.editing);
  useBuildStore((s) => s.version);
  const me = useGameStore((s) => s.profile?.profileId);
  const p = selected ? pieces.index.get(selected) : undefined;
  const [draft, setDraft] = useState('');
  if (!p) return null;
  const mine = p.ownerId === me;
  // A helper added it for you (you host it, shared/src/helpers.ts): you may always remove it.
  const hosted = !mine && !!me && p.hostId === me;
  return <SelectionCardBody key={p.id} p={p} mine={mine} hosted={hosted} draft={draft} setDraft={setDraft} editing={editing} />;
}

/**
 * Brief TD: in the Remove tool, all year, "Take down my holiday pieces (N)" — only while I own at least one
 * wreath or holiday tree; asks once more before anything goes (the server takes only my own pieces).
 */
function TakeDownButton() {
  useBuildStore((s) => s.version);
  const me = useGameStore((s) => s.profile?.profileId);
  const pending = useTakeDown((s) => s.pending);
  const [asking, setAsking] = useState(false);
  const n = myHolidayPieces(pieces.index.all(), me).length;
  useEffect(() => {
    if (!n) setAsking(false);
  }, [n]);
  if (!n) return null;
  return (
    <div className="build-card" data-testid="take-down" data-count={n} style={{ flexWrap: 'wrap' }}>
      {asking ? (
        <>
          <span className="build-card__text" data-testid="take-down-confirm-text">
            {confirmText(n)}
          </span>
          <button type="button" className="btn btn--primary btn--sm" disabled={pending} onClick={() => takeDownSeasonal() && setAsking(false)} data-testid="take-down-yes">
            Yes
          </button>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => setAsking(false)} data-testid="take-down-cancel">
            Cancel
          </button>
        </>
      ) : (
        <button type="button" className="btn btn--ghost btn--sm" disabled={pending} onClick={() => setAsking(true)} data-testid="take-down-button">
          Take down my holiday pieces ({n})
        </button>
      )}
    </div>
  );
}

/** Homes on the selection card: Make this my home / This is your home + Stop calling this home, and the server's answer. */
function HomeControls({ pieceId }: { pieceId: string }) {
  const me = useGameStore((s) => s.profile?.profileId);
  const mine = useHomesStore((s) => (me ? s.homes[me] : undefined));
  const result = useHomesStore((s) => s.result);
  const pending = useHomesStore((s) => s.pending > 0);
  useBuildStore((s) => s.version);
  const house = houseOfPiece(pieceId);
  const isHome = !!mine && !!house && house.doorPieceId === mine.doorPieceId;
  const recent = result && Date.now() - result.at < 8000 ? result : null;
  if (!house && !isHome && !(recent && !recent.ok)) return null;
  return (
    <div className="build-card__text" data-testid="home-controls" data-home={isHome ? 'yes' : 'no'}>
      {isHome ? <span className="build-card__by" data-testid="home-is-yours">This is your home</span> : null}
      {recent && !recent.ok ? (
        <span className="build-card__by" role="status" data-testid="home-refusal">
          {recent.text}
        </span>
      ) : null}
      {isHome ? (
        <button type="button" className="btn btn--ghost btn--sm" disabled={pending} onClick={() => homeActions.clear()} data-testid="home-stop">
          Stop calling this home
        </button>
      ) : house ? (
        <button type="button" className="btn btn--primary btn--sm" disabled={pending} onClick={() => homeActions.set(pieceId)} data-testid="home-make">
          Make this my home
        </button>
      ) : null}
    </div>
  );
}

/** "Built by …", or for helper pieces "Added by <helper> for you / for <owner>". */
function builtByText(p: NonNullable<ReturnType<typeof pieces.index.get>>, mine: boolean, hosted: boolean): string {
  if (hosted) return `Added by ${p.ownerName || 'a helper'} for you`;
  if (p.hostId) {
    const host = helperNameOf(p.hostId) || 'a neighbour';
    return mine ? `Added by you for ${host}` : `Added by ${p.ownerName || 'a helper'} for ${host}`;
  }
  return mine ? 'Built by you' : `Built by ${p.ownerName || 'someone'}`;
}

function SelectionCardBody({ p, mine, hosted = false, draft, setDraft, editing }: { p: NonNullable<ReturnType<typeof pieces.index.get>>; mine: boolean; hosted?: boolean; draft: string; setDraft(v: string): void; editing: string | null }) {
  const def = PIECES[p.kind];
  const variant = def.variants.find((v) => v.id === p.variant)?.name;
  const max = def.textMax ?? CONFIG.building.signMaxLength;
  if (editing === p.id && def.textFormat === 'menu') {
    // Brief MN: Edit words on a menu is the menu editor (the draft starts from the stored menu).
    return (
      <div className="build-card build-card--edit" data-testid="build-edit" style={{ flexWrap: 'wrap' }}>
        <MenuEditor value={draft || menuText(menuDraft(p.text))} onChange={setDraft} />
        <button type="button" className="btn btn--primary btn--sm" onClick={() => editText(p.id, draft || (p.text ?? ''))} disabled={!draft.trim()} data-testid="build-edit-save">
          Save
        </button>
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => useBuildStore.getState().set({ editing: null })}>
          Cancel
        </button>
      </div>
    );
  }
  if (editing === p.id) {
    return (
      <div className="build-card build-card--edit" data-testid="build-edit">
        <label className="build-sign">
          <span className="visually-hidden">New words</span>
          <input type="text" className="build-sign__input" value={draft} maxLength={max} onChange={(e) => setDraft(e.target.value)} data-testid="build-edit-text" autoFocus />
          <span className="build-sign__count">{max - [...draft].length}</span>
        </label>
        <button type="button" className="btn btn--primary btn--sm" onClick={() => editText(p.id, draft)} disabled={!draft.trim()} data-testid="build-edit-save">
          Save
        </button>
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => useBuildStore.getState().set({ editing: null })}>
          Cancel
        </button>
      </div>
    );
  }
  return (
    <div className="build-card" data-testid="build-selected" data-owner={mine ? 'me' : 'other'} data-hosted={hosted ? 'yes' : undefined} style={{ flexWrap: 'wrap' }}>
      <div className="build-card__text">
        <span className="build-card__title">
          {def.name}
          {variant ? <span className="build-card__sub"> · {variant}</span> : null}
        </span>
        <span className="build-card__by" data-testid="build-by">{builtByText(p, mine, hosted)}</span>
        {p.text ? <span className="build-card__quote">“{def.textFormat === 'menu' ? menuReportText(p.text) : p.text}”</span> : null}
      </div>
      {mine ? <HomeControls pieceId={p.id} /> : null}
      {mine && def.text ? (
        <button
          type="button"
          className="btn btn--ghost btn--sm"
          onClick={() => {
            setDraft(p.text ?? '');
            useBuildStore.getState().set({ editing: p.id });
          }}
          data-testid="build-edit-open"
        >
          Edit words
        </button>
      ) : null}
      {mine || hosted ? (
        <button type="button" className="btn btn--danger btn--sm" onClick={() => removePiece(p.id)} data-testid="build-remove">
          Remove
        </button>
      ) : null}
      {!mine ? (
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => reportPiece(p.id)} data-testid="build-report">
          <Icon name="flag" size={16} /> Report
        </button>
      ) : null}
      {!mine && !hosted ? <ModRemoveButton pieceId={p.id} /> : null}
    </div>
  );
}

/** Brief MO: "Remove (moderator)" on someone else's piece, two taps; shown to moderator sessions only (the server decides). */
function ModRemoveButton({ pieceId }: { pieceId: string }) {
  const moderator = useModStore((s) => s.moderator);
  const [c, setC] = useState<ConfirmState>(CONFIRM_IDLE);
  if (!moderator) return null;
  const armed = isArmed(c, pieceId, Date.now());
  return (
    <button
      type="button"
      className={`btn btn--danger btn--sm${armed ? ' is-on' : ''}`}
      onClick={() => {
        const r = confirmStep(c, { type: 'tap', key: pieceId, now: Date.now() });
        setC(r.state);
        if (r.fire) modActions.removePiece(pieceId);
      }}
      data-testid="build-mod-remove"
      data-armed={armed ? 'yes' : undefined}
    >
      {armed ? 'Tap again: Remove (moderator)' : 'Remove (moderator)'}
    </button>
  );
}

function clearLabel(kind: string | undefined): string {
  return kind === 'rock' ? 'Clear rock' : kind === 'tree' ? 'Clear tree' : 'Clear bush';
}

/** A bush / rock / tree picked with the clear (or remove) tool; a protected one says why it stays. */
function NatureCard() {
  const id = useBuildStore((s) => s.selectedNature);
  const cleared = useBuildStore((s) => s.cleared);
  if (!id) return null;
  const n = natureItem(id);
  if (!n) return null;
  const what = n.kind === 'rock' ? 'Small rock' : n.kind === 'tree' ? 'Tree' : 'Bush';
  const v = validateClear(id, { builderPos: null, cleared });
  const sub = !v.ok
    ? refusalText(v.reason, v.label)
    : n.kind === 'tree'
      ? `Uses ${CONFIG.building.clear.treeCost} of your daily clears. Grows back after a while unless you build near it.`
      : 'Grows back by itself after a while unless you build here.';
  return (
    <div className="build-card" data-testid="build-nature" data-nature={id} data-clearable={v.ok ? 'yes' : 'no'}>
      <div className="build-card__text">
        <span className="build-card__title">{what}</span>
        <span className="build-card__by" data-testid={v.ok ? undefined : 'build-nature-refusal'}>
          {sub}
        </span>
      </div>
      {v.ok ? (
        <button type="button" className="btn btn--primary btn--sm" onClick={() => clearNature(id)} data-testid="build-clear">
          {clearLabel(n.kind)}
        </button>
      ) : null}
    </div>
  );
}

/**
 * Keep the touch joystick / action button clear of the dock: lift them above it — unless the dock sits
 * between them (phone landscape: the dock leaves both sides free), where lifting would only push the
 * action button into the camera buttons.
 */
function useTouchClearance(ref: React.RefObject<HTMLDivElement | null>, layout: string) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const root = document.documentElement;
    const prev = root.style.getPropertyValue('--ew-touch-bottom');
    const apply = () => {
      const r = el.getBoundingClientRect();
      // side zones of the thumb controls (player/TouchControls: 22 px margin, 124 px joystick, 96 px button)
      const between = r.left >= 22 + 124 + 4 && r.right <= window.innerWidth - (22 + 96 + 4);
      if (between) {
        if (prev) root.style.setProperty('--ew-touch-bottom', prev);
        else root.style.removeProperty('--ew-touch-bottom');
      } else root.style.setProperty('--ew-touch-bottom', `${Math.round(r.height + 22)}px`);
    };
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    window.addEventListener('resize', apply);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', apply);
      if (prev) root.style.setProperty('--ew-touch-bottom', prev);
      else root.style.removeProperty('--ew-touch-bottom');
    };
  }, [ref, layout]);
}

function Dock() {
  const touch = useIsTouch();
  const ref = useRef<HTMLDivElement>(null);
  // Every entry into build mode (and every orientation change) starts with the strip collapsed.
  const strip = useMediaQuery(STRIP_QUERY);
  useEffect(() => dockEvent({ type: 'enter' }), []);
  useEffect(() => dockEvent({ type: 'orient' }), [strip]);
  useTouchClearance(ref, strip ? 'strip' : 'dock');
  return strip ? <StripDock touch={touch} dockRef={ref} /> : <FullDock touch={touch} dockRef={ref} />;
}

function FullDock({ touch, dockRef }: { touch: boolean; dockRef: React.RefObject<HTMLDivElement | null> }) {
  const mode = useBuildStore((s) => s.mode);
  const kind = useBuildStore((s) => s.kind);
  const ghostOk = useBuildStore((s) => !!s.ghost?.ok);
  const cornerPick = useBuildStore((s) => !!s.ghost && !s.ghost.ok && /corner/.test(s.ghost.message));
  const dragPending = useBuildStore((s) => s.drag?.phase === 'pending' && s.drag.cells.some((c) => c.ok));
  const isRoof = PIECES[kind].param === 'roof';
  useBuildStore((s) => s.version);
  // Next (one more along the run) is for one-at-a-time building; in Line / Area / Room the drag makes the
  // run, so the dock leaves it out there (N still works) and the bar stays one row.
  const dragMode = useBuildStore((s) => s.dragMode);
  const repeat = canRepeat() && !(dragMode !== 'single' && modeApplies(dragMode, kind));
  const canUndo = useBuildStore((s) => s.undo.some((id) => pieces.index.get(id)));
  const [more, setMore] = useState(false);

  return (
    <div className={`build-dock${touch ? ' is-touch' : ''}`} ref={dockRef} data-testid="build-dock" data-mode={mode}>
      <StatusLine touch={touch} />
      {mode === 'remove' ? <SelectionCard /> : null}
      {mode === 'remove' ? <TakeDownButton /> : null}
      {mode === 'remove' || mode === 'clear' ? <NatureCard /> : null}
      <div className="build-panel">
        {mode === 'place' ? <Palette /> : null}
        {mode === 'place' && isRoof ? <RoofOptions /> : null}
        <div className="build-bar">
          {mode === 'place' ? (
            <>
              <Variants kind={kind} />
              {PIECES[kind].text ? <SignInput /> : null}
              <DragModeToggle inline={!touch} />
              <StoreyControl />
            </>
          ) : (
            <span className="build-bar__note">
              {mode === 'clear' ? 'Bushes, small rocks and trees on open land (a tree uses 3 clears). The Woods and the town’s gardens stay.' : 'Remove your own pieces, and pieces helpers added for you. A piece holding up more of yours goes last; anyone else’s resting on it goes with it.'}
            </span>
          )}
          <div className="build-actions">
            {mode === 'place' ? (
              <button type="button" className="build-act" onClick={() => rotate(1)} aria-label={isRoof ? 'Turn the ridge' : 'Rotate piece'} title="Rotate (R)" data-testid="build-rotate">
                <Glyph d={ROTATE} />
                <span className="build-act__label">{isRoof ? 'Ridge' : 'Rotate'}</span>
              </button>
            ) : null}
            {mode === 'place' && repeat ? (
              <button type="button" className="build-act" onClick={() => nextSegment()} aria-label="Next along the run" title="Next along the run (N)" data-testid="build-next">
                <Glyph d={NEXT} />
                <span className="build-act__label">Next</span>
              </button>
            ) : null}
            <button type="button" className={`build-act${mode === 'remove' ? ' is-on' : ''}`} onClick={() => setTool(mode === 'remove' ? 'place' : 'remove')} aria-pressed={mode === 'remove'} data-testid="build-tool-remove">
              <Glyph d={ERASE} />
              <span className="build-act__label">{mode === 'remove' ? 'Build' : 'Remove'}</span>
            </button>
            <button type="button" className={`build-act${mode === 'clear' ? ' is-on' : ''}`} onClick={() => setTool(mode === 'clear' ? 'place' : 'clear')} aria-pressed={mode === 'clear'} data-testid="build-tool-clear">
              <Glyph d={LEAF_ICON} />
              <span className="build-act__label">{mode === 'clear' ? 'Build' : 'Clear'}</span>
            </button>
            <button type="button" className="build-act" onClick={() => undo()} disabled={!canUndo} aria-label="Undo last piece" data-testid="build-undo">
              <Glyph d={UNDO} />
              <span className="build-act__label">Undo</span>
            </button>
            <span className="build-more">
              <button type="button" className="build-act build-act--quiet" onClick={() => setMore((v) => !v)} aria-expanded={more} aria-label="More" data-testid="build-more">
                <span className="build-act__dots" aria-hidden="true">···</span>
              </button>
              {more ? (
                <span className="build-menu" role="menu">
                  <BuildOverlayToggle />
                  <button
                    type="button"
                    role="menuitem"
                    className="build-menu__item"
                    onClick={() => {
                      setMore(false);
                      unstuck();
                    }}
                    data-testid="build-unstuck"
                  >
                    Stuck? Back to the Town Square
                  </button>
                </span>
              ) : null}
            </span>
            {mode === 'place' && touch ? (
              <button type="button" className="btn btn--primary build-place" onClick={() => placeGhost()} disabled={!ghostOk && !cornerPick && !dragPending} data-testid="build-place">
                <Glyph d={PLACE} size={18} /> Place
              </button>
            ) : null}
            <button type="button" className={`btn ${touch && mode === 'place' ? 'btn--ghost' : 'btn--primary'} build-done`} onClick={() => exitBuild()} data-testid="build-done">
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Landscape phones: the slim build strip. One row of 44 px targets — chosen-piece chip (opens the palette
 * over the strip), Rotate, Undo, ···, Place, Done — plus the sign words row for pieces with text. The ···
 * menu holds the storey control, Next, the Remove / Clear tools and Unstuck. Every test id of the full
 * dock is kept (only one of the two is ever mounted).
 */
function StripDock({ touch, dockRef }: { touch: boolean; dockRef: React.RefObject<HTMLDivElement | null> }) {
  const mode = useBuildStore((s) => s.mode);
  const kind = useBuildStore((s) => s.kind);
  const thumb = useBuildStore((s) => s.thumbs[s.kind]);
  const palette = useBuildStore((s) => s.paletteOpen && s.mode === 'place');
  const ghostOk = useBuildStore((s) => !!s.ghost?.ok);
  const cornerPick = useBuildStore((s) => !!s.ghost && !s.ghost.ok && /corner/.test(s.ghost.message));
  const dragPending = useBuildStore((s) => s.drag?.phase === 'pending' && s.drag.cells.some((c) => c.ok));
  const lock = useBuildStore((s) => s.lockLevel);
  const isRoof = PIECES[kind].param === 'roof';
  useBuildStore((s) => s.version);
  const repeat = canRepeat();
  const canUndo = useBuildStore((s) => s.undo.some((id) => pieces.index.get(id)));
  const [more, setMore] = useState(false);
  const place = mode === 'place';
  useEffect(() => {
    if (!place) setMore(false);
  }, [place]);
  const tool = (next: 'remove' | 'clear') => {
    setMore(false);
    setTool(next);
  };

  return (
    <div className="build-dock build-dock--strip is-touch" ref={dockRef} data-testid="build-dock" data-mode={mode} data-layout={palette ? 'strip-palette' : 'strip'} data-camera-cover="">
      <StatusLine touch={touch} />
      {mode === 'remove' ? <SelectionCard /> : null}
      {mode === 'remove' ? <TakeDownButton /> : null}
      {mode === 'remove' || mode === 'clear' ? <NatureCard /> : null}
      {palette ? (
        <div className="build-panel build-overlay" data-testid="build-palette-overlay">
          <Palette onPick={() => dockEvent({ type: 'pick', kind: useBuildStore.getState().kind })} />
          {isRoof ? <RoofOptions /> : null}
          <div className="build-bar">
            <Variants kind={kind} />
            <button type="button" className="btn btn--ghost btn--sm build-overlay__close" onClick={() => dockEvent({ type: 'collapse' })} data-testid="build-palette-close">
              Close
            </button>
          </div>
        </div>
      ) : null}
      <div className="build-panel build-strip" data-testid="build-strip">
        {place && PIECES[kind].text ? <SignInput /> : null}
        <div className="build-strip__row">
          {place ? (
            <button type="button" className={`build-chip${palette ? ' is-on' : ''}`} onClick={() => dockEvent({ type: 'chip' })} aria-expanded={palette} aria-label={`${PIECES[kind].name} — choose a piece`} data-testid="build-chip" data-kind={kind}>
              <span className="build-chip__img">{thumb ? <img src={thumb} alt="" draggable={false} /> : <span className="build-tile__ph" />}</span>
              <span className="build-chip__name">{PIECES[kind].name}</span>
              {lock !== null && !isRoof ? <span className="build-chip__lvl">{lock === 0 ? 'G' : lock + 1}</span> : null}
            </button>
          ) : (
            <button type="button" className="build-act build-act--wide is-on" onClick={() => setTool('place')} aria-pressed="true" data-testid={mode === 'remove' ? 'build-tool-remove' : 'build-tool-clear'}>
              <Glyph d={mode === 'remove' ? ERASE : LEAF_ICON} />
              <span className="build-act__label">Back to building</span>
            </button>
          )}
          {place ? (
            <button type="button" className="build-act" onClick={() => rotate(1)} aria-label={isRoof ? 'Turn the ridge' : 'Rotate piece'} title="Rotate (R)" data-testid="build-rotate">
              <Glyph d={ROTATE} />
            </button>
          ) : null}
          <button type="button" className="build-act" onClick={() => undo()} disabled={!canUndo} aria-label="Undo last piece" data-testid="build-undo">
            <Glyph d={UNDO} />
          </button>
          <span className="build-more">
            <button type="button" className={`build-act${more ? ' is-open' : ''}`} onClick={() => setMore((v) => !v)} aria-expanded={more} aria-label="More" data-testid="build-more">
              <span className="build-act__dots" aria-hidden="true">···</span>
            </button>
            {more ? (
              <span className="build-menu build-menu--strip" role="menu" data-testid="build-menu">
                {place ? <StoreyControl /> : null}
                {place ? <DragModeToggle /> : null}
                <BuildOverlayToggle />
                {place && repeat ? (
                  <button
                    type="button"
                    role="menuitem"
                    className="build-menu__item"
                    onClick={() => {
                      setMore(false);
                      nextSegment();
                    }}
                    data-testid="build-next"
                  >
                    Next along the run
                  </button>
                ) : null}
                {place ? (
                  <>
                    <button type="button" role="menuitem" className="build-menu__item" onClick={() => tool('remove')} data-testid="build-tool-remove">
                      Remove or report a piece
                    </button>
                    <button type="button" role="menuitem" className="build-menu__item" onClick={() => tool('clear')} data-testid="build-tool-clear">
                      Clear a bush, rock or tree
                    </button>
                  </>
                ) : null}
                <button
                  type="button"
                  role="menuitem"
                  className="build-menu__item"
                  onClick={() => {
                    setMore(false);
                    unstuck();
                  }}
                  data-testid="build-unstuck"
                >
                  Stuck? Back to the Town Square
                </button>
              </span>
            ) : null}
          </span>
          {place ? (
            <button type="button" className="btn btn--primary build-place" onClick={() => placeGhost()} disabled={!ghostOk && !cornerPick && !dragPending} data-testid="build-place">
              <Glyph d={PLACE} size={18} /> Place
            </button>
          ) : null}
          <button type="button" className="btn btn--ghost build-done" onClick={() => exitBuild()} data-testid="build-done">
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * "<name> · built by <player>": a quiet label when you walk up to a building
 * with a name board (nearest within a few metres, outside build mode too).
 */
function NamePrompt() {
  const [label, setLabel] = useState<{ name: string; by: string; home?: string } | null>(null);
  useEffect(() => {
    const t = setInterval(() => {
      const lp = runtime.localPlayer;
      if (!lp.ready) return setLabel(null);
      // Near a home: "Fern Cottage · Ivy's home · 2 inside" (the count from this room's synced positions; none shown for 0).
      const home = homeNear(lp.x, lp.z, 4);
      if (home) {
        const n = insideCount(home);
        const text = homeLabel(home.name, home.ownerName);
        const cut = home.name ? home.name.length : text.length;
        const next = { name: text.slice(0, cut), by: `${text.slice(cut)}${n >= 1 ? ` · ${n} inside` : ''}`, home: home.profileId };
        return setLabel((cur) => (cur?.name === next.name && cur?.by === next.by && cur?.home === next.home ? cur : next));
      }
      let best: { name: string; by: string; home?: string } | null = null;
      let bd = 6;
      for (const p of pieces.index.query({ minX: lp.x - 7, maxX: lp.x + 7, minZ: lp.z - 7, maxZ: lp.z + 7 })) {
        if (!p.text || !PIECES[p.kind].mount || PIECES[p.kind].textFormat) continue; // (a menu board is not a name)
        const d = Math.hypot(p.x - lp.x, p.z - lp.z);
        if (d < bd) {
          bd = d;
          best = { name: p.text, by: ` · built by ${p.ownerName || 'someone'}` };
        }
      }
      setLabel((cur) => (cur?.name === best?.name && cur?.by === best?.by ? cur : best));
    }, 400);
    return () => clearInterval(t);
  }, []);
  if (!label) return null;
  return (
    <div className="build-nameprompt" data-testid="build-name-prompt" role="status" {...(label.home ? { 'data-home': label.home } : {})}>
      <span className="build-nameprompt__name">{label.name}</span>
      <span className="build-nameprompt__by">{label.by}</span>
    </div>
  );
}

/** Mounted by the HUD: the building-name label, and the dock while building. */
export function BuildUi() {
  const mode = useBuildStore((s) => s.mode);
  const connected = useGameStore((s) => s.connection === 'connected');
  useEffect(() => {
    if (!connected && mode !== 'off') exitBuild();
  }, [connected, mode]);
  return (
    <>
      {mode === 'off' ? <NamePrompt /> : null}
      {mode === 'off' ? null : <Dock />}
    </>
  );
}

export { enterBuild };
