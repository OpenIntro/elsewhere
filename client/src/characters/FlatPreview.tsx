/**
 * The avatar preview without WebGL: a flat figure in the chosen colours (skin, hair, top, bottoms,
 * shoes; body shape and hair length roughly). Shown by CharacterPreview when its 3D canvas could not
 * start or was lost, so the player can still pick a look and continue into the world.
 */
import { APPEARANCE_CATALOG, type Appearance } from '@elsewhere/shared';
import '../ui/errors.css';

export interface FlatColors {
  skin: string;
  hair: string;
  shirt: string;
  pants: string;
  shoes: string;
  /** Torso width factor (body shape). */
  width: number;
  /** Figure height factor (body shape). */
  height: number;
  /** No hair drawn (bald styles). */
  bald: boolean;
}

const FALLBACK = '#9a8a7a';

function hexOf(list: readonly { id: string; hex?: string }[], id: string): string {
  return list.find((o) => o.id === id)?.hex ?? FALLBACK;
}

/** The colours and proportions of the flat figure for an appearance (pure). */
export function flatColors(a: Appearance): FlatColors {
  const body = String(a.body);
  return {
    skin: hexOf(APPEARANCE_CATALOG.skin, a.skin),
    hair: hexOf(APPEARANCE_CATALOG.hairColor, a.hairColor),
    shirt: hexOf(APPEARANCE_CATALOG.shirtColor, a.shirtColor),
    pants: hexOf(APPEARANCE_CATALOG.pantsColor, a.pantsColor),
    shoes: hexOf(APPEARANCE_CATALOG.shoeColor, a.shoeColor),
    width: body === 'round' || body === 'sturdy' ? 1.18 : body === 'small' ? 0.95 : 1,
    height: body === 'tall' ? 1.08 : body === 'small' ? 0.9 : 1,
    bald: /bald|none|shaved/i.test(String(a.hairStyle)),
  };
}

export interface FlatPreviewProps {
  appearance: Appearance;
  /** Short reason (shown small, so it can be read off the screen). */
  reason?: string;
  onRetry?(): void;
  small?: boolean;
}

export function FlatPreview({ appearance, reason, onRetry, small = false }: FlatPreviewProps) {
  const c = flatColors(appearance);
  const w = 34 * c.width;
  const cx = 60;
  const top = 160 - 150 * c.height;
  const head = top + 22;
  return (
    <div className={`flat-preview${small ? ' flat-preview--small' : ''}`} data-testid="flat-preview">
      <svg className="flat-preview__figure" viewBox="0 0 120 170" role="img" aria-label="Your character (flat preview)" preserveAspectRatio="xMidYMid meet">
        <ellipse cx={cx} cy={164} rx={30} ry={4} fill="rgba(0,0,0,0.25)" />
        {/* legs + shoes */}
        <rect x={cx - w / 2 + 4} y={head + 78} width={w / 2 - 6} height={(160 - head - 84) | 0} rx={5} fill={c.pants} />
        <rect x={cx + 2} y={head + 78} width={w / 2 - 6} height={(160 - head - 84) | 0} rx={5} fill={c.pants} />
        <rect x={cx - w / 2 + 1} y={156} width={w / 2 - 1} height={7} rx={3.5} fill={c.shoes} />
        <rect x={cx + 1} y={156} width={w / 2 - 1} height={7} rx={3.5} fill={c.shoes} />
        {/* arms */}
        <rect x={cx - w / 2 - 9} y={head + 30} width={10} height={44} rx={5} fill={c.shirt} />
        <rect x={cx + w / 2 - 1} y={head + 30} width={10} height={44} rx={5} fill={c.shirt} />
        <circle cx={cx - w / 2 - 4} cy={head + 76} r={5} fill={c.skin} />
        <circle cx={cx + w / 2 + 4} cy={head + 76} r={5} fill={c.skin} />
        {/* torso */}
        <rect x={cx - w / 2} y={head + 26} width={w} height={58} rx={12} fill={c.shirt} />
        {/* head + hair */}
        {c.bald ? null : <circle cx={cx} cy={head - 3} r={21} fill={c.hair} />}
        <circle cx={cx} cy={head} r={18} fill={c.skin} />
        {c.bald ? null : <path d={`M${cx - 19} ${head - 2} Q${cx} ${head - 30} ${cx + 19} ${head - 2} Q${cx} ${head - 14} ${cx - 19} ${head - 2}Z`} fill={c.hair} />}
        <circle cx={cx - 6} cy={head + 2} r={1.8} fill="#2a1e18" />
        <circle cx={cx + 6} cy={head + 2} r={1.8} fill="#2a1e18" />
        <path d={`M${cx - 5} ${head + 9} Q${cx} ${head + 13} ${cx + 5} ${head + 9}`} stroke="#2a1e18" strokeWidth={1.5} fill="none" strokeLinecap="round" />
      </svg>
      <p className="flat-preview__note">No 3D preview on this device right now. You can still choose your look.</p>
      {reason ? (
        <p className="flat-preview__err" data-testid="flat-preview-reason">
          {reason}
        </p>
      ) : null}
      {onRetry ? (
        <button
          type="button"
          className="flat-preview__retry"
          data-testid="preview-retry"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={onRetry}
        >
          Try 3D again
        </button>
      ) : null}
    </div>
  );
}
