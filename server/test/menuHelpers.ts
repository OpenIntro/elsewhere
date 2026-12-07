/** Brief MN: shared set-up of the menu tests (server/test/menu.test.ts, menuOrder.test.ts). */
import { expect } from 'vitest';
import { PIECES, type BuildPlacePayload, type BuildResultPayload, type PieceKind } from '@elsewhere/shared';
import type { World } from './helpers.js';

/** The 4 × 4 hut of the homes tests: wall lines x −20..−16, z −1..3, doorway (−19, 3). */
export const HUT = { x0: -20, z0: -1, x1: -16, z1: 3, x: -18, z: 1 };
export const STAND = { x: -18, z: 5.5 };
export const INSIDE = { x: -18, z: 1 };
export const MENU = JSON.stringify({ t: 'Ivy’s kitchen', l: [['Fig cake', '2', 'p'], ['Mint tea', '', 'c'], ['Bread', '3 shells', 'p']] });

let req = 0;
export async function place(w: World, sid: string, kind: PieceKind, x: number, z: number, rot = 0, level = 0, extra: Partial<BuildPlacePayload> = {}): Promise<BuildResultPayload> {
  await w.building!.place(w.ctx, sid, { reqId: ++req, kind, variant: PIECES[kind].variants[0]!.id, x, z, rot, level, ...extra });
  const all = w.received(sid, 'build_result') as BuildResultPayload[];
  return all[all.length - 1]!;
}
export async function edit(w: World, sid: string, id: string, text: unknown): Promise<BuildResultPayload> {
  await w.building!.editText(w.ctx, sid, { reqId: ++req, id, text } as never);
  const all = w.received(sid, 'build_result') as BuildResultPayload[];
  return all[all.length - 1]!;
}
/** The hut's walls (no roof: a walled room). */
export async function hut(w: World, sid: string, owner?: (i: number) => string | undefined): Promise<void> {
  const segs: [PieceKind, number, number, number][] = [
    ['wall', HUT.x0 + 1, HUT.z0, 0],
    ['wall', HUT.x0 + 3, HUT.z0, 0],
    ['wall', HUT.x0, HUT.z0 + 1, 1],
    ['wall', HUT.x0, HUT.z0 + 3, 1],
    ['wall', HUT.x1, HUT.z0 + 1, 1],
    ['wall', HUT.x1, HUT.z0 + 3, 1],
    ['doorway', HUT.x0 + 1, HUT.z1, 0],
    ['wall_window', HUT.x0 + 3, HUT.z1, 0],
  ];
  for (let i = 0; i < segs.length; i++) {
    const [k, x, z, rot] = segs[i]!;
    const r = await place(w, owner?.(i) ?? sid, k, x, z, rot);
    expect(r, `${k} ${x},${z}: ${r.message}`).toMatchObject({ ok: true });
  }
}
/** A menu board on the north wall's inner face (x −17, the wall z −1, facing +z into the hut). */
export const BOARD = { x: HUT.x0 + 3, z: HUT.z0, rot: 0 };

