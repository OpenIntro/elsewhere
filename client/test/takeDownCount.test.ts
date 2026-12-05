/**
 * Cycle 09, Brief TD: the local count behind "Take down my holiday pieces (N)" (client/src/build/actions.ts
 * `takeDownCount`): your own festive pieces only (wreath, holiday tree) — not string lights, the wall lantern
 * or snowmen, not anyone else's (a helper's wreath on your wall stays theirs). The button shows while it is ≥ 1.
 */
import { describe, expect, it } from 'vitest';
import { PIECES, PIECE_KINDS, PieceIndex, type PieceKind, type PieceRecord } from '@elsewhere/shared';
import { takeDownCount } from '../src/build/actions.js';

let n = 0;
function piece(kind: PieceKind, ownerId: string, extra: Partial<PieceRecord> = {}): PieceRecord {
  n++;
  return { id: `p${n}`, kind, variant: PIECES[kind].variants[0]!.id, x: n * 3, z: 0, rot: 0, level: 0, y: 0, ownerId, ownerName: ownerId, createdAt: n, ...extra };
}

describe('Brief TD: the local take-down count', () => {
  it('counts only your own wreaths and holiday trees', () => {
    const index = new PieceIndex<PieceRecord>();
    for (const p of [
      piece('wreath', 'me'),
      piece('holiday_tree', 'me'),
      piece('holiday_tree', 'me', { level: 1 }),
      piece('string_lights', 'me'),
      piece('wall_lantern', 'me'),
      piece('snowman', 'me'),
      piece('crate', 'me'),
      piece('wreath', 'them'),
      piece('holiday_tree', 'them'),
      // A helper's wreath hung for me (I host it): theirs, not counted for me.
      piece('wreath', 'helper', { hostId: 'me' }),
    ])
      index.add(p);
    expect(takeDownCount(index, 'me')).toBe(3);
    expect(takeDownCount(index, 'them')).toBe(2);
    expect(takeDownCount(index, 'helper')).toBe(1);
    expect(takeDownCount(index, 'nobody')).toBe(0);
  });

  it('no profile yet → 0 (no button)', () => {
    const index = new PieceIndex<PieceRecord>();
    index.add(piece('wreath', ''));
    expect(takeDownCount(index, undefined)).toBe(0);
    expect(takeDownCount(index, null)).toBe(0);
    expect(takeDownCount(index, '')).toBe(0);
  });

  it('festive means PIECES[kind].seasonal === "festive" (today: wreath and holiday tree only)', () => {
    const festive = PIECE_KINDS.filter((k) => PIECES[k].seasonal === 'festive');
    expect([...festive].sort()).toEqual(['holiday_tree', 'wreath']);
    const index = new PieceIndex<PieceRecord>();
    for (const k of PIECE_KINDS) index.add(piece(k, 'me'));
    expect(takeDownCount(index, 'me')).toBe(festive.length);
  });

  it('follows removals (the count drops as pieces go)', () => {
    const index = new PieceIndex<PieceRecord>();
    const a = piece('wreath', 'me');
    const b = piece('holiday_tree', 'me');
    index.add(a);
    index.add(b);
    expect(takeDownCount(index, 'me')).toBe(2);
    index.remove(a.id);
    expect(takeDownCount(index, 'me')).toBe(1);
    index.remove(b.id);
    expect(takeDownCount(index, 'me')).toBe(0);
  });
});
