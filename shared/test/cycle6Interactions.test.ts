/**
 * Cycle 06 QA: how the briefs that share `validatePlacement` meet once merged — GZ's variant lock (the first
 * statement), ST's stairs hook (next), H2's helper branch (after it). Fixture: the ST two-storey house
 * (shared/test/stairsFixture.ts), owned by OWNER, with flight A placed.
 */
import { describe, expect, it } from 'vitest';
import { PIECES, STAIRS_TEXT, refusalText, validatePlacement, type HelperHome, type PieceKind, type PlacementResult } from '@elsewhere/shared';
import { BASE, COLS, FLIGHT_A, OWNER, ROWS, SITE, indexOf, piece, stairsHouse } from './stairsFixture.js';

const HELPER = 'helper';
const ROOM = { minX: SITE.x - 4, maxX: SITE.x + 4, minZ: SITE.z - 4, maxZ: SITE.z + 4 };
const HELPING: HelperHome[] = [{ ownerId: OWNER, room: ROOM } as HelperHome];
const text = (r: PlacementResult) => (r.ok ? 'ok' : refusalText(r.reason, r.label));

function withFlight() {
  const house = stairsHouse();
  const r = validatePlacement({ kind: 'stairs', variant: PIECES.stairs.variants[0]!.id, ...FLIGHT_A }, { index: indexOf(house), builderId: OWNER, builderPos: null, players: [] });
  if (!r.ok) throw new Error(`flight refused: ${r.reason}`);
  return [...house, piece('stairs', r.x, r.z, r.rot, r.level, r.y)];
}
function helperPlaces(kind: PieceKind, x: number, z: number, variant = PIECES[kind].variants[0]!.id, unlocked?: ReadonlySet<string>) {
  return validatePlacement({ kind, variant, x, z, rot: 0, level: 0 }, { index: indexOf(withFlight()), builderId: HELPER, builderPos: null, players: [], helping: HELPING, ...(unlocked ? { unlocked } : {}) });
}

describe('cycle 06 interactions (GZ lock → ST stairs → H2 helpers)', () => {
  it('a helper placing stairs in the owner’s home is refused with the stairs text', () => {
    const r = validatePlacement({ kind: 'stairs', variant: PIECES.stairs.variants[0]!.id, x: SITE.x + 2.5, z: SITE.z + 0.5, rot: 0, level: 0 }, { index: indexOf(withFlight()), builderId: HELPER, builderPos: null, players: [], helping: HELPING });
    expect(text(r)).toBe(STAIRS_TEXT.helper);
  });

  it('H2: a helper’s rug on the owner’s floor beside the flight is hosted; on the flight it is refused', () => {
    const beside = helperPlaces('rug', COLS[3]!, ROWS[1]!);
    expect(beside).toMatchObject({ ok: true, hostId: OWNER });
    // Same height as the owner's own rug there (the helper's piece stands on the owner's boards).
    const own = validatePlacement({ kind: 'rug', variant: PIECES.rug.variants[0]!.id, x: COLS[3]!, z: ROWS[1]!, rot: 0, level: 0 }, { index: indexOf(withFlight()), builderId: OWNER, builderPos: null, players: [] });
    expect(own.ok && beside.ok && beside.y).toBe(own.ok && own.y);
    expect(beside.ok && beside.y).toBeGreaterThan(BASE);
    expect(helperPlaces('bed', FLIGHT_A.x, FLIGHT_A.z).ok).toBe(false);
  });

  it('GZ: the lock answers first for every kind, stairs included; the stairs have no locked style', () => {
    expect(PIECES.stairs.variants.every((v) => !v.unlockedBy)).toBe(true);
    // A locked wall style from a helper inside a home with a flight: `locked`, before stairs or helper rules.
    const locked = helperPlaces('wall', COLS[3]!, ROWS[1]!, 'oxblood', new Set());
    expect(locked).toMatchObject({ ok: false, reason: 'locked' });
    // A style that is not the stairs' own is a bad variant, not a lock.
    const r = validatePlacement({ kind: 'stairs', variant: 'oxblood', ...FLIGHT_A }, { index: indexOf(stairsHouse()), builderId: OWNER, builderPos: null, players: [], unlocked: new Set() });
    expect(r).toMatchObject({ ok: false, reason: 'bad_variant' });
  });
});
