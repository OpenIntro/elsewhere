/**
 * Character customization: live <CharacterPreview>, option chips/swatches driven
 * entirely by the shared catalogs (APPEARANCE_CATALOG / ACCESSORY_CATALOG),
 * randomize, optional display-name field. Used in onboarding and in-game
 * (Settings → Edit character), where the caller sends C2S.updateProfile.
 */
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import {
  ACCESSORY_CATALOG,
  APPEARANCE_CATALOG,
  CONFIG,
  randomAppearance,
  randomDisplayName,
  validateDisplayName,
  type AccessorySlot,
  type AnimState,
  type Appearance,
  type AppearanceSlot,
  type CatalogOption,
  type ColorOption,
  type DisplayNameError,
} from '@elsewhere/shared';
import { CharacterPreview } from '../characters/index.js';
import { usePreviewCanvas } from '../characters/CharacterPreview.js';
import { usePreviewLook } from '../characters/previewLook.js';
import { cameraControls } from '../player/index.js';
import { Icon } from './icons.js';

export interface CustomizationScreenProps {
  initial: Appearance;
  onSave(appearance: Appearance, name?: string): void;
  onCancel(): void;
  /** Show the display-name field (in-game edit). */
  initialName?: string;
  showName?: boolean;
  saveLabel?: string;
  cancelLabel?: string;
  /** 'screen' = full-screen onboarding layout; 'panel' = inside a sheet. */
  layout?: 'screen' | 'panel';
  busy?: boolean;
  error?: string | null;
}

const SLOT_LABEL: Record<AppearanceSlot | AccessorySlot, string> = {
  body: 'Shape',
  skin: 'Skin',
  hairStyle: 'Hairstyle',
  hairColor: 'Hair colour',
  face: 'Face',
  shirtStyle: 'Top',
  shirtColor: 'Top colour',
  pantsStyle: 'Bottoms',
  pantsColor: 'Bottoms colour',
  shoeStyle: 'Shoes',
  shoeColor: 'Shoe colour',
  hat: 'Hat',
  eyewear: 'Eyewear',
  neck: 'Neck',
  back: 'On your back',
};

type Group = { id: string; label: string; slots: (AppearanceSlot | AccessorySlot)[] };
const GROUPS: readonly Group[] = [
  { id: 'body', label: 'Body', slots: ['body', 'skin'] },
  { id: 'hair', label: 'Hair', slots: ['hairStyle', 'hairColor'] },
  { id: 'face', label: 'Face', slots: ['face'] },
  { id: 'outfit', label: 'Outfit', slots: ['shirtStyle', 'shirtColor', 'pantsStyle', 'pantsColor', 'shoeStyle', 'shoeColor'] },
  { id: 'extras', label: 'Extras', slots: ['hat', 'eyewear', 'neck', 'back'] },
];

export const NAME_ERRORS: Record<DisplayNameError, string> = {
  too_short: `At least ${CONFIG.profile.displayNameMin} characters.`,
  too_long: `At most ${CONFIG.profile.displayNameMax} characters.`,
  invalid_characters: 'Letters, numbers, spaces and . _ - ’ only, starting with a letter or number.',
  reserved: 'That name is reserved. Try another.',
};

function isAccessory(slot: string): slot is AccessorySlot {
  return slot in ACCESSORY_CATALOG;
}

function optionsFor(slot: AppearanceSlot | AccessorySlot): readonly (CatalogOption | ColorOption)[] {
  return isAccessory(slot) ? ACCESSORY_CATALOG[slot] : APPEARANCE_CATALOG[slot];
}

function valueOf(a: Appearance, slot: AppearanceSlot | AccessorySlot): string {
  return isAccessory(slot) ? a.accessories[slot] : a[slot];
}

function withValue(a: Appearance, slot: AppearanceSlot | AccessorySlot, id: string): Appearance {
  if (isAccessory(slot)) return { ...a, accessories: { ...a.accessories, [slot]: id } };
  return { ...a, [slot]: id } as Appearance;
}

function SlotPicker({ slot, appearance, onPick }: { slot: AppearanceSlot | AccessorySlot; appearance: Appearance; onPick(id: string): void }) {
  const opts = optionsFor(slot);
  const current = valueOf(appearance, slot);
  const isColor = opts.length > 0 && 'hex' in opts[0]!;
  const id = useId();
  const currentLabel = opts.find((o) => o.id === current)?.label;
  return (
    <fieldset className="slot">
      <legend className="slot__legend" id={id}>
        <span>{SLOT_LABEL[slot]}</span>
        {isColor && currentLabel ? <span className="slot__current">{currentLabel}</span> : null}
      </legend>
      <div className={isColor ? 'swatches' : 'chips'} role="radiogroup" aria-labelledby={id}>
        {opts.map((o) =>
          'hex' in o ? (
            <button
              key={o.id}
              type="button"
              role="radio"
              aria-checked={current === o.id}
              aria-label={o.label}
              title={o.label}
              className={`swatch${current === o.id ? ' is-on' : ''}`}
              style={{ '--sw': o.hex } as React.CSSProperties}
              onClick={() => onPick(o.id)}
            />
          ) : (
            <button key={o.id} type="button" role="radio" aria-checked={current === o.id} className={`chip${current === o.id ? ' is-on' : ''}`} onClick={() => onPick(o.id)}>
              {o.label}
            </button>
          ),
        )}
      </div>
    </fieldset>
  );
}

export function CustomizationScreen({
  initial,
  onSave,
  onCancel,
  initialName,
  showName = false,
  saveLabel = 'Save',
  cancelLabel = 'Cancel',
  layout = 'screen',
  busy = false,
  error = null,
}: CustomizationScreenProps) {
  const [appearance, setAppearance] = useState<Appearance>(initial);
  const [group, setGroup] = useState(GROUPS[0]!.id);
  const [name, setName] = useState(initialName ?? '');
  const [touched, setTouched] = useState(false);
  const [anim, setAnim] = useState<AnimState>('idle');
  const animTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const nameId = useId();

  useEffect(() => () => {
    if (animTimer.current) clearTimeout(animTimer.current);
  }, []);

  const flourish = (a: AnimState, ms: number) => {
    setAnim(a);
    if (animTimer.current) clearTimeout(animTimer.current);
    animTimer.current = setTimeout(() => setAnim('idle'), ms);
  };

  const nameCheck = validateDisplayName(name);
  const nameError = showName && touched && !nameCheck.ok ? NAME_ERRORS[nameCheck.reason] : null;
  const canSave = !busy && (!showName || nameCheck.ok);

  const randomize = () => {
    setAppearance(randomAppearance());
    flourish('wave', CONFIG.emotes.waveDurationMs);
  };

  const save = () => {
    setTouched(true);
    if (!canSave) return;
    onSave(appearance, showName && nameCheck.ok ? nameCheck.name : undefined);
  };

  const active = GROUPS.find((g) => g.id === group) ?? GROUPS[0]!;

  // Brief PO (cycle 11): where the Cancel / Save bar sticks to the bottom of a scrolling sheet (phones), the scroll
  // area reserves its height: anything scrolled into view (a heading, a focused chip) stops above the bar instead of
  // under it. DOM only; the scroll area is the nearest scrolling ancestor (the sheet's body).
  const actionsRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const bar = actionsRef.current;
    if (!bar || typeof window === 'undefined') return;
    let scroller: HTMLElement | null = null;
    const fit = () => {
      if (scroller) scroller.style.scrollPaddingBottom = '';
      scroller = null;
      if (getComputedStyle(bar).position !== 'sticky') return;
      for (let el = bar.parentElement; el; el = el.parentElement) {
        if (/(auto|scroll)/.test(getComputedStyle(el).overflowY)) {
          scroller = el;
          break;
        }
      }
      if (scroller) scroller.style.scrollPaddingBottom = `${Math.ceil(bar.getBoundingClientRect().height) + 8}px`;
    };
    fit();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(fit) : null;
    ro?.observe(bar);
    window.addEventListener('resize', fit);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', fit);
      if (scroller) scroller.style.scrollPaddingBottom = '';
    };
  }, []);

  // Brief QL: in the world on the phone / safe tiers there is no preview canvas (one WebGL context on the
  // page): your own character in the world wears the draft look while this is open (local only; nothing
  // is sent before Save), and the saved look comes back when it closes.
  const inWorld = !usePreviewCanvas();
  useEffect(() => {
    if (inWorld) usePreviewLook.getState().set(appearance);
  }, [inWorld, appearance]);
  useEffect(() => {
    if (!inWorld) return;
    return () => usePreviewLook.getState().clear();
  }, [inWorld]);

  return (
    // In the world (no stage) the sheet body scrolls the whole editor: it keeps its own height instead of
    // squeezing the options into what is left of a peek-height sheet.
    <div className={`customize customize--${layout}${inWorld ? ' customize--in-world' : ''}`} data-testid="customize" style={inWorld ? { flexShrink: 0 } : undefined}>
      {inWorld ? (
        <div className="customize__worldbar" data-testid="customize-in-world" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, alignSelf: 'start' }}>
          <span className="field__hint">Your character shows the look. Turn the view with ↺ ↻.</span>
          {/* The HUD's camera buttons hide while a sheet is open: the same turns, here. */}
          <span style={{ display: 'flex', gap: 6 }}>
            <button type="button" className="icon-btn icon-btn--sm" aria-label="Turn view left" onClick={() => cameraControls.rotateLeft()} data-testid="customize-turn-left">
              <Icon name="rotateL" size={18} />
            </button>
            <button type="button" className="icon-btn icon-btn--sm" aria-label="Turn view right" onClick={() => cameraControls.rotateRight()} data-testid="customize-turn-right">
              <Icon name="rotateR" size={18} />
            </button>
          </span>
          <button type="button" className="btn btn--ghost btn--sm" onClick={randomize} data-testid="randomize">
            <Icon name="dice" size={18} /> Surprise me
          </button>
        </div>
      ) : (
        <div className="customize__stage">
          <CharacterPreview appearance={appearance} anim={anim} spin={0} className="customize__preview" />
          <span className="customize__hint" aria-hidden="true">Drag to turn</span>
          <button type="button" className="btn btn--ghost btn--sm customize__random" onClick={randomize} data-testid="randomize">
            <Icon name="dice" size={18} /> Surprise me
          </button>
        </div>
      )}

      <div className="customize__panel">
        {showName ? (
          <div className="field">
            <label htmlFor={nameId} className="field__label">
              Display name
            </label>
            <div className="field__row">
              <input
                id={nameId}
                className={`input${nameError ? ' is-invalid' : ''}`}
                value={name}
                maxLength={CONFIG.profile.displayNameMax + 4}
                autoComplete="off"
                spellCheck={false}
                aria-invalid={!!nameError}
                aria-describedby={nameError ? `${nameId}-e` : undefined}
                onChange={(e) => setName(e.target.value)}
                onBlur={() => setTouched(true)}
              />
              <button type="button" className="icon-btn" aria-label="Suggest a name" title="Suggest a name" onClick={() => setName(randomDisplayName())}>
                <Icon name="dice" size={20} />
              </button>
            </div>
            {nameError ? (
              <p className="field__error" id={`${nameId}-e`} role="alert">
                {nameError}
              </p>
            ) : null}
          </div>
        ) : null}

        <div className="tabs" role="tablist" aria-label="Appearance">
          {GROUPS.map((g) => (
            <button
              key={g.id}
              type="button"
              role="tab"
              id={`cz-tab-${g.id}`}
              aria-selected={g.id === group}
              aria-controls="cz-tabpanel"
              className={g.id === group ? 'is-on' : ''}
              onClick={() => setGroup(g.id)}
            >
              {g.label}
            </button>
          ))}
        </div>

        <div className="customize__options" role="tabpanel" id="cz-tabpanel" aria-labelledby={`cz-tab-${active.id}`}>
          {active.slots.map((slot) => (
            <SlotPicker key={slot} slot={slot} appearance={appearance} onPick={(id) => setAppearance((a) => withValue(a, slot, id))} />
          ))}
        </div>

        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}

        <div className="customize__actions" ref={actionsRef} data-testid="customize-actions">
          <button type="button" className="btn btn--quiet" onClick={onCancel}>
            {cancelLabel}
          </button>
          <button type="button" className="btn btn--primary" onClick={save} disabled={!canSave} data-testid="customize-save">
            {busy ? 'Saving…' : saveLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
