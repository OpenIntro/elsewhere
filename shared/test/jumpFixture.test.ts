/**
 * Brief JP (cycle 07): the jump golden. 500 seeded jumps — in the fixture yard (shared/test/jumpYard.ts:
 * every standable kind, walls, a fence with a crate behind it, a gate, a half wall, a house) from the
 * ground and perched on a top, with full and budget-shortened hops, and on the Town Square with no
 * pieces (static colliders: buildings, the fountain, lamps) — replayed through `planJump` and compared
 * exactly with `fixtures/jumps.json`, recorded at JP's commit.
 *
 * Re-record only by the cycle 07 procedure (ARCHITECTURE.md, "Jump"): a change to the jump rule or to
 * the static world near the yard or the square is reviewed like the movement fixtures, then
 * `JUMP_FIXTURE_RECORD=1 npx vitest run shared/test/jumpFixture.test.ts` writes the file again.
 * The ground movement fixtures (MF's) are separate tests and are not touched by jumping.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CONFIG, PIECES, createCollisionWorld, footprintOf, isWalkable, mulberry32, planJump, PieceIndex, type PieceRecord } from '@elsewhere/shared';
import { YARD, world, yardPieces } from './jumpYard.js';

const FILE = fileURLToPath(new URL('./fixtures/jumps.json', import.meta.url));
const COUNT = 500;
const R = CONFIG.movement.playerRadius;
const round = (v: number) => Math.round(v * 1e6) / 1e6;

type Row = [region: number, fx: number, fz: number, yaw: number, maxDist: number, perched: number, kind: number, ax: number, az: number, piece: number, toY: number, ms: number];

function record(): Row[] {
  const rand = mulberry32(0x4a554d50); // "JUMP"
  const yard = yardPieces();
  const y = world(yard);
  const town = { world: createCollisionWorld(), index: new PieceIndex<PieceRecord>() };
  const tops = yard.filter((p) => PIECES[p.kind].standTop);
  const rows: Row[] = [];
  let guard = 0;
  while (rows.length < COUNT && guard++ < 100_000) {
    const inTown = rand() < 0.3;
    const yaw = round((rand() * 2 - 1) * Math.PI);
    const maxDist = rand() < 0.8 ? CONFIG.jump.distance : round(0.3 + rand() * 1.3);
    let from: { x: number; z: number };
    let perched: PieceRecord | null = null;
    if (inTown) {
      from = { x: round((rand() * 2 - 1) * 14), z: round(2 + (rand() * 2 - 1) * 14) };
      if (!isWalkable(from, R, town.world)) continue;
    } else if (rand() < 0.25) {
      // Perched on a random top, somewhere over it.
      perched = tops[Math.floor(rand() * tops.length)]!;
      const fp = footprintOf(perched);
      from = { x: round(fp.minX + 0.05 + rand() * (fp.maxX - fp.minX - 0.1)), z: round(fp.minZ + 0.05 + rand() * (fp.maxZ - fp.minZ - 0.1)) };
    } else {
      from = { x: round(YARD.x + (rand() * 2 - 1) * 6), z: round(YARD.z + (rand() * 2 - 1) * 5) };
      if (!isWalkable(from, R, y.world)) continue;
    }
    const w = inTown ? town : y;
    const plan = planJump({ index: w.index, from, level: 0, yaw, perchedOn: perched, maxDist, world: w.world });
    rows.push([inTown ? 1 : 0, from.x, from.z, yaw, maxDist, perched ? yard.indexOf(perched) : -1, plan.kind === 'top' ? 1 : 0, plan.at.x, plan.at.z, plan.piece ? yard.indexOf(plan.piece as PieceRecord) : -1, plan.toY, plan.durationMs]);
  }
  return rows;
}

describe('the jump golden (fixtures/jumps.json)', () => {
  it(`${COUNT} seeded jumps in the yard and the town replay exactly`, () => {
    const rows = record();
    expect(rows.length).toBe(COUNT);
    if (process.env.JUMP_FIXTURE_RECORD === '1') {
      writeFileSync(FILE, `${JSON.stringify({ note: 'Brief JP jump golden: shared/test/jumpFixture.test.ts (re-record only by the cycle 07 procedure)', count: rows.length, rows })}\n`);
    }
    const golden = JSON.parse(readFileSync(FILE, 'utf8')) as { count: number; rows: Row[] };
    expect(golden.count).toBe(COUNT);
    const diff: number[] = [];
    for (let i = 0; i < COUNT; i++) if (JSON.stringify(rows[i]) !== JSON.stringify(golden.rows[i])) diff.push(i);
    expect(diff, `changed rows: ${diff.slice(0, 10).join(', ')}`).toEqual([]);
    // The golden covers what it should: tops of several kinds, perched starts, the town, short hops.
    const tops = new Set(golden.rows.filter((r) => r[6] === 1 && r[5] === -1).map((r) => r[9]));
    expect(tops.size).toBeGreaterThanOrEqual(5);
    expect(golden.rows.filter((r) => r[5] >= 0).length).toBeGreaterThan(30);
    expect(golden.rows.filter((r) => r[5] >= 0 && r[6] === 0).length).toBeGreaterThan(10);
    expect(golden.rows.filter((r) => r[0] === 1).length).toBeGreaterThan(80);
    expect(golden.rows.filter((r) => r[4] < CONFIG.jump.distance).length).toBeGreaterThan(40);
  });
});
