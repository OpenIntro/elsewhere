/**
 * Brief TQ: the town through the seasons, on the real merged world (buildWorld).
 * Constraint 1: every chunk's positions / normals / uvs / cut slots and baked colours equal a build of 9b85599
 * (the table below was recorded from `git archive 9b85599`; tags consume no randomness and move nothing).
 * Constraint 2: in summer (and with TOWN_BLOOMS = 'summer') every chunk's colours equal the baked ones.
 * Constraint 4: interior chunks are never registered; nothing is written before the first payload.
 * The applier writes and uploads only the tagged ranges, within SEASON_CHUNK_MS per call (fake clock).
 */
import type { BufferAttribute } from 'three';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { SEASON_PHASES, type SeasonPhase } from '@elsewhere/shared';
import { buildWorld, townTemplatesFor, type BuiltWorld } from '../src/world/Architecture.js';
import { bloomPalette, bloomStage } from '../src/world/bloomLook.js';
import { PAGE_WINTER_BEDS, SEASON_CHUNK_MS, colourHash, resetSeasonTemplates, seasonLookFrame, seasonLookSnapshot, setTownTemplates, type TownTemplate } from '../src/world/seasonLook.js';

/** chunk → [vertices, position, normal, uv, cut, colour] hashes, from a build of 9b85599. */
const AT_9B85599: Record<string, [number, string, string, string, string, string]> = {
  'cafe:solid': [135936, 'c280df3f', '6e40ff1c', '9e3e8745', '083779c5', 'e0f251ff'],
  'cafe:window': [4920, '353f0d7f', '1e46d47d', '7fe33c8d', '998ca725', '3045c36d'],
  'cafe:sign': [18, 'e9780529', 'a110851b', '4400b078', 'c211a50d', '2b57db5d'],
  'cafe:plant': [10092, 'f690649f', '445ccf55', 'e9ea7eed', 'd7b3ca35', '9e953295'],
  'cafe:glazed': [912, '7dce4697', '0ae81eca', '2409c6a1', 'dff2cf05', '51104a3e'],
  'int_cafe:solid': [70980, '15f24a19', 'f3cfe1fa', '95ca38de', 'a3dd1615', '6812e7e9'],
  'int_cafe:glazed': [7356, '2a24feac', '967c7459', '5e4e1275', '7d6fc275', 'fcef2cc9'],
  'int_cafe:sign': [12, '781e2ce9', 'aaec37e9', 'e0d25485', 'cebc62b5', 'f3e22395'],
  'int_cafe:plant': [8040, '5de84c8c', '79f00d89', 'fe35d485', 'e6fbc0e5', '1a7ddd85'],
  'general_store:solid': [114282, 'a467b94c', 'ca7fadce', '6f71f3c6', 'd5f2ebed', '886605af'],
  'general_store:sign': [18, 'b455099f', '24a4e3cb', '2326c9b3', 'b411a50d', '2b57db5d'],
  'general_store:window': [5184, 'ca6f7bd1', 'af165fc5', '1219baa5', '0ff67ac5', 'cec46e19'],
  'general_store:plant': [2400, '34d3a175', 'ff97b265', '9c69ef45', 'cdd40545', '2c966565'],
  'int_general_store:solid': [94668, 'c5ccc8cf', 'c4d32602', '9a7ef69d', 'f5ddcdb5', '5348d205'],
  'int_general_store:glazed': [4272, '8828d7d7', 'c985fdbd', 'b5e36591', '81415985', 'e4d325a5'],
  'int_general_store:window': [324, 'e1046a41', '8fd3e861', '0f03e895', '9e600615', '1af42f59'],
  'int_general_store:plant': [216, 'e0af0975', '7c5578f1', 'a5448d05', 'f8241ba5', '32dfc055'],
  'town_hall:solid': [161886, 'e47079c8', '06bff9f8', '44b34442', 'cdf9ec7d', 'f988daba'],
  'town_hall:window': [7104, 'f077d3c5', 'f3726343', '60fb2ad1', '1ce180c5', 'fe56169d'],
  'town_hall:sign': [18, '7b98698d', '6bfdb38d', 'e4154d0d', '9f51a50d', '2b57db5d'],
  'town_hall:plant': [4548, '64df5cd9', '8e6a7764', 'a80cbc95', '6ea18015', '01c3966d'],
  'int_town_hall:solid': [83832, '70747746', '4e07f996', 'aff179cd', 'b8c76425', 'b6c94630'],
  'int_town_hall:sign': [6, 'e4bf2f23', '2911a50d', '1c65b57d', 'e527879d', 'ad11a50d'],
  'int_town_hall:glazed': [144, '33c2b2c0', '5d934fc4', '6d704989', '725c3305', 'be1fe8b5'],
  'int_town_hall:plant': [5940, 'c5aceec3', '17a743ca', '13c77f65', 'cce31ed5', '42963a8d'],
  'int_town_hall:window': [324, '3eda24b1', '04279eb5', 'c3548245', '1d200615', '0b25be35'],
  'workshop:solid': [87144, '61656fb1', '0f316b06', '25a37dd1', '7bbe04e5', '45f29f4b'],
  'workshop:sign': [18, 'cc66dc51', '23bca13f', '35954d0d', '3a11a50d', '2b57db5d'],
  'workshop:window': [5184, 'aa38e1c2', 'b14b1ad5', 'b753302d', '541e7ac5', 'd6e1d289'],
  'int_workshop:solid': [69684, '5bda1d12', '38cc756b', '2b165e7c', '998ef2d5', '9eefbcdb'],
  'int_workshop:glazed': [960, 'fe1e57e4', '21bb73c1', '0b328045', '2a74a0c5', 'a23e5835'],
  'res_house_1:solid': [88956, '09e82f32', '4358a9b5', '0f9dda4d', 'c045d175', 'db35ae05'],
  'res_house_1:sign': [6, 'f36440ab', 'a4f509d7', '3a9a38e3', 'f927879d', 'ad11a50d'],
  'res_house_1:window': [3564, '23a3a9ae', '53c5305d', 'dc68595d', '7c777c35', '701a03e1'],
  'res_house_1:plant': [11880, '8f911999', '2287f921', '7d3cd84d', 'bcb14ce5', '6fe9368d'],
  'int_house_1:solid': [48936, '83bb9b1d', 'da0ebdfa', '3bcf4de3', '3daf53e5', '1cdfcb79'],
  'int_house_1:plant': [2400, '6660bb26', 'c10839d6', '9c69ef45', '7ab40545', 'e1de6ab5'],
  'int_house_1:glazed': [2772, '6d109b69', '609f5e71', '587586c5', 'cf350355', '7ef962d5'],
  'res_house_2:solid': [71418, '1c953ccf', '85d5fd01', '653a295d', '8f1c0b2d', '478e99ae'],
  'res_house_2:sign': [6, '80a0cfe5', '35830e83', '059a38e3', '0cf7879d', 'ad11a50d'],
  'res_house_2:window': [3564, 'e0f3c577', 'dc9e87d9', 'ca4f60b5', '85c77c35', '23fe06c1'],
  'res_house_2:plant': [14820, 'a2636fa7', '6e271765', '36d470ed', '0fd14e95', '7142e70a'],
  'int_house_2:solid': [49356, 'fb5e8c35', '5e9bdf38', 'cd377e43', 'e8ab19b5', 'c2d55f68'],
  'int_house_2:plant': [2760, 'de57c369', '57227d8d', '35cfcbc5', 'dcc0c065', 'c3fa2035'],
  'int_house_2:glazed': [2892, 'a81c3c01', 'c9416511', 'bb1d6dd5', '51651bb5', '786ceba5'],
  'res_house_3:solid': [62676, '0a391644', 'a8009826', 'f11765bb', '5b210b55', 'e1bbf7ce'],
  'res_house_3:sign': [12, '5fe30450', 'c4a42405', '4de0cb65', 'bdfc62b5', 'f3e22395'],
  'res_house_3:window': [2592, '0c13e875', '64b7e2c5', '93c548ad', '893aec45', '62b4fa3d'],
  'res_house_3:plant': [10164, 'c008b317', '7ef4a445', '47988375', 'f2b218d5', '3152de90'],
  'int_house_3:solid': [24684, '3acf4784', 'd3e66c91', '93ac8c18', '99d61e35', '5eee4657'],
  'int_house_3:sign': [6, '2b7a5db8', '8ded75ad', 'fb6f58e3', '7f77879d', 'ad11a50d'],
  'int_house_3:glazed': [96, '4ff1c6e0', 'c0bd5ee5', '6b384ec5', '3ad73145', 'd426edc5'],
  'int_house_3:plant': [2160, 'b7ca53b5', '12552f32', 'd4c30f85', '01b12c85', '51399c45'],
  'res_house_4:solid': [49476, '29d4a41b', '4a6ef730', '79b81689', 'e5770615', 'f6af376e'],
  'res_house_4:window': [2268, '044f0580', 'e827e645', 'dfa9cfe5', 'dfcf10f5', '9cf2e831'],
  'res_house_4:plant': [13020, '99258ebf', '1297573d', '0be7a9ed', '631d18f5', '4bba32a5'],
  'res_house_4:sign': [12, 'c86fe616', '44edcec5', '87bbe1b3', 'e23c62b5', 'f3e22395'],
  'res_house_5:solid': [42948, '6384c551', '4e7b5974', '9ad96949', 'ee357815', '65cde455'],
  'res_house_5:window': [1944, '66a74da6', '7ffc8b25', '789b8d15', 'fc775aa5', 'b46d2fdd'],
  'res_house_5:plant': [15132, '83a4a48b', 'be64443d', 'fd4969b5', '850535f5', '5e969d01'],
  'res_house_5:sign': [12, '727f9e97', '4a794b55', 'd76f14ed', 'e23c62b5', 'f3e22395'],
  'waterfront:solid': [107076, 'a8922130', 'fe213124', '8e4b928f', '393cfa15', '18cf68b2'],
  'waterfront:sign': [18, '249a0241', 'a8fdb38d', '856bcac8', '1a91a50d', '2b57db5d'],
  'waterfront:window': [960, '7c31747d', 'a622bd63', 'a4106195', '511ca0c5', 'e79c0be5'],
  'waterfront:glazed': [360, 'f4175933', 'f1b9763f', 'd07d7399', 'ee60a8e5', '1e123f81'],
  'int_boathouse:solid': [44400, 'c46a0442', '95db7281', '1aa1a119', '4c2ab085', 'd5c77360'],
  'int_boathouse:glazed': [120, '375f193f', '6d9bcb15', '3dd9bc15', 'd9ab7825', 'a15cfbdd'],
  'town_square:solid': [76800, 'aa57b1a7', '5d8eec1c', 'ed1e7341', '6ad58dc5', '7a65e32e'],
  'town_square:sign': [48, '6e4b0ce8', '20b96691', 'fe06348a', 'c655ff85', '7a5c3305'],
  'town_square:plant': [38424, '64c71058', '35d6fb5f', 'db4df105', '59db8ca5', '358d2df5'],
  'residential:solid': [32412, '0b21c895', 'ae011269', '9104bea1', 'a8860bf5', 'cd34ae6d'],
  'residential:sign': [12, '69a36609', '9985aa21', 'e3925485', 'e23c62b5', 'f3e22395'],
  'residential:plant': [4560, 'eb6cfe33', '36811eb1', 'abaee505', '2f6eb405', 'efa6bde9'],
  'residential:glazed': [144, '41c5cbe5', '75821c85', '6d704989', '725c3305', 'cc20dd9e'],
  'woods:solid': [84942, 'd902aace', '639b86c6', 'a54ece11', 'c614a93d', 'd6f972b6'],
  'woods:sign': [12, '3e6fc0a4', '8a0ccb75', '53044a85', 'e23c62b5', 'f3e22395'],
  'woods:plant': [4704, '0383ee9d', '4e0741b1', 'b1b1de25', '5ce0d945', '390d5423'],
  'woods:glazed': [504, '0d48be95', '38dabd88', '91d87015', 'e0798625', 'ed060881'],
  'the_unknown:solid': [41424, 'fcf1d87f', '2625981c', '5ef3b585', '546bf405', 'e693d546'],
  'the_unknown:sign': [18, 'd5314f38', '57976e5b', '86646478', '4211a50d', '2b57db5d'],
  'the_unknown:plant': [5040, 'a3160dfb', '85d655c5', '150d7885', '1935f585', 'ee476dd1'],
  'cove_meadow:solid': [672, '0f972d1c', '3b9dd199', '168e76ed', '2516e645', 'a6a1cba7'],
  'cove_meadow:sign': [12, 'eaaf8498', '3ce02571', '106f64d5', 'e23c62b5', 'f3e22395'],
  'misc:solid': [7332, '188e3fd8', '3e14ff4d', '2f3b586d', '13240d95', '1061424c'],
  'misc:plant': [3120, 'f6ec973f', '2ea5b285', '20383a85', 'd9a86f85', '71481cbe'],
};

let world: BuiltWorld;
let town: TownTemplate[];
const attr = (t: TownTemplate) => t.attribute as unknown as BufferAttribute;

/** A fake clock: every read advances it by `tick` ms. */
function fakeClock(tick: number) {
  let now = 0;
  return () => (now += tick);
}
/** Run frames until the town's step is complete (returns the number of calls). */
function runTo(phase: SeasonPhase | null, progress: number, clock?: () => number): number {
  for (let i = 1; i < 100_000; i++) {
    seasonLookFrame(phase, progress, clock);
    if (seasonLookSnapshot().town.pending === null) return i;
  }
  throw new Error('town step never completed');
}
/** Every colour of a template outside its tagged ranges, hashed. */
function untaggedHash(t: TownTemplate, a: Float32Array): string {
  const c = a.slice();
  for (const r of t.ranges) c.fill(0, r.start * 3, (r.start + r.count) * 3);
  return colourHash(c);
}

beforeAll(() => {
  resetSeasonTemplates();
  world = buildWorld();
  town = townTemplatesFor(world);
}, 35_000); // Cycle 13 VT: 3.11 s CPU alone (median of 3, one worker); 10 x that, rounded up to 5 s (min 15 s)
afterAll(() => setTownTemplates([]));

describe('town geometry is vertex-for-vertex the 9b85599 build (constraint 1)', () => {
  it('the same chunks, and every attribute of every chunk hashes as at 9b85599', () => {
    expect(world.chunks.map((c) => `${c.key}:${c.bucket}`).sort()).toEqual(Object.keys(AT_9B85599).sort());
    for (const c of world.chunks) {
      const h = (n: string) => colourHash((c.geometry.attributes[n] as BufferAttribute).array as Float32Array);
      const want = AT_9B85599[`${c.key}:${c.bucket}`]!;
      expect([c.geometry.attributes.position!.count, h('position'), h('normal'), h('uv'), h('cut'), h('color')], `${c.key}:${c.bucket}`).toEqual(want);
    }
  });
});

describe('registration (constraint 4)', () => {
  it('every outdoor chunk with tagged ranges is a town template; interiors never', () => {
    const want = world.chunks.filter((c) => !c.key.startsWith('int_') && (c.tagged?.length ?? 0) > 0).map((c) => `${c.key}:${c.bucket}`);
    expect(town.map((t) => t.key)).toEqual(want);
    expect(town.some((t) => t.key.startsWith('int_'))).toBe(false);
    // interiors do have tagged parts (indoor pots), they just never register
    expect(world.chunks.some((c) => c.key.startsWith('int_') && (c.tagged?.length ?? 0) > 0)).toBe(true);
    // the Town Square (beds, the flower cart) and the cottages (window boxes) are among them
    expect(town.map((t) => t.key)).toEqual(expect.arrayContaining(['town_square:plant', 'res_house_1:plant']));
    expect(town.length).toBeGreaterThan(5);
    // the cart's petals are 'bloom' (boxes keep sprigs), the beds 'bedBloom'
    const sq = town.find((t) => t.key === 'town_square:plant')!;
    expect(new Set(sq.ranges.map((r) => r.tag))).toEqual(new Set(['bloom', 'bedBloom', 'bloomLeaf']));
  });

  it("TOWN_BLOOMS = 'summer': nothing registered", () => {
    expect(townTemplatesFor(world, 'summer')).toEqual([]);
    for (const phase of SEASON_PHASES) expect(bloomStage(phase, 0.3, 'summer')).toBe('summer');
  });

  it('the same world gives the same template objects (baked copied once)', () => {
    expect(townTemplatesFor(world)).toBe(town);
  });
});

describe('the town applier', () => {
  it('writes nothing before the first payload (phase null)', () => {
    setTownTemplates(town);
    const spies = town.map((t) => vi.spyOn(attr(t), 'addUpdateRange'));
    const before = town.map((t) => colourHash(t.attribute.array));
    for (let i = 0; i < 5; i++) seasonLookFrame(null, 0);
    expect(spies.every((s) => s.mock.calls.length === 0)).toBe(true);
    expect(town.map((t) => colourHash(t.attribute.array))).toEqual(before);
    expect(seasonLookSnapshot().town.stage).toBeNull();
    expect(seasonLookSnapshot().town.firstWriteCall).toBe(0);
    // the first call with a phase writes (never an earlier one)
    const calls = seasonLookSnapshot().town.calls;
    runTo('deep_winter', 0.5);
    expect(seasonLookSnapshot().town.firstWriteCall).toBe(calls + 1);
    runTo('summer', 0.5);
    spies.forEach((s) => s.mockRestore());
  });

  it('every phase: only tagged ranges written and uploaded; untagged colours and positions as baked; summer = baked exactly', () => {
    setTownTemplates(town);
    const untagged = town.map((t) => untaggedHash(t, t.attribute.array));
    const positions = Object.fromEntries(town.map((t) => [t.key, AT_9B85599[t.key]![1]]));
    const bakedColour = Object.fromEntries(town.map((t) => [t.key, AT_9B85599[t.key]![5]]));
    const spies = town.map((t) => vi.spyOn(attr(t), 'addUpdateRange'));
    const visits: [SeasonPhase, number, string][] = [
      ['deep_winter', 0.5, 'bare'],
      ['late_winter', 0.5, 'snowdrop'],
      ['early_spring', 0.2, 'crocus'],
      ['early_spring', 0.7, 'daffodil'],
      ['spring', 0.3, 'tulip'],
      ['autumn', 0.5, 'aster'],
      ['summer', 0.5, 'summer'],
      ['deep_winter', 0.1, 'bare'],
      ['summer', 0.9, 'summer'],
    ];
    const hashes = new Map<string, string>();
    for (const [phase, p, stage] of visits) {
      runTo(phase, p);
      const s = seasonLookSnapshot().town;
      expect(s.stage, `${phase} ${p}`).toBe(stage);
      expect(s.registered).toBe(town.length);
      town.forEach((t, i) => {
        expect(untaggedHash(t, t.attribute.array), `${t.key} untagged at ${stage}`).toBe(untagged[i]);
        expect(s.chunks[t.key]!.positions, `${t.key} positions at ${stage}`).toBe(positions[t.key]);
        expect(s.chunks[t.key]!.baked).toBe(bakedColour[t.key]);
        if (stage === 'summer') expect(s.chunks[t.key]!.colour, `${t.key} summer`).toBe(bakedColour[t.key]);
      });
      const all = town.map((t) => s.chunks[t.key]!.colour).join();
      if (stage !== 'summer') expect(town.some((t) => s.chunks[t.key]!.colour !== bakedColour[t.key]), stage).toBe(true);
      if (hashes.has(stage)) expect(all, `${stage} is deterministic`).toBe(hashes.get(stage));
      hashes.set(stage, all);
    }
    // every stage looks different
    expect(new Set(hashes.values()).size).toBe(hashes.size);
    // every upload lies inside the tagged ranges (array elements, 3 per vertex)
    town.forEach((t, i) => {
      const inside = (s: number, c: number) => {
        // the call may span adjacent ranges: walk them
        let at = s;
        const end = s + c;
        for (const r of t.ranges) if (r.start * 3 === at) at += r.count * 3;
        return at >= end;
      };
      for (const [s, c] of spies[i]!.mock.calls) expect(inside(s, c), `${t.key} upload ${s}+${c}`).toBe(true);
      expect(spies[i]!.mock.calls.length).toBeGreaterThan(0);
    });
    spies.forEach((s) => s.mockRestore());
  });

  it('stays within SEASON_CHUNK_MS per call (fake clock) and spreads a step over frames', () => {
    setTownTemplates(town);
    runTo('summer', 0.5);
    const tick = 0.01;
    const clock = fakeClock(tick);
    let calls = 0;
    for (let i = 0; i < 100_000; i++) {
      const before = clock();
      seasonLookFrame('deep_winter', 0.5, clock);
      const spent = clock() - before - tick; // minus the read that measures it
      // one group of adjacent ranges (a few clock reads) may run past the check, as the nature applier does
      expect(spent).toBeLessThan(SEASON_CHUNK_MS + 0.1);
      calls++;
      if (seasonLookSnapshot().town.pending === null) break;
    }
    expect(calls).toBeGreaterThan(1);
    const s = seasonLookSnapshot().town;
    expect(s.stage).toBe('bare');
    expect(s.lastMs).toBeGreaterThan(0);
    runTo('summer', 0.5);
  });
});

describe('winter beds (cycle 12, Brief WB)', () => {
  it("default: the page's look is 'mulch' and the bare town is the same as before (pinned hashes above untouched)", () => {
    expect(PAGE_WINTER_BEDS).toBe('mulch');
  });

  it('?winterBeds=frost: read once at boot; the town and the garden pieces both take the frost table, only tagged ranges change', async () => {
    // The mulch bare town, from this (default) module.
    setTownTemplates(town);
    runTo('deep_winter', 0.5);
    const mulch = town.map((t) => colourHash(t.attribute.array));
    runTo('summer', 0.5);
    setTownTemplates([]);
    const untagged = town.map((t) => untaggedHash(t, t.attribute.array));

    // A page opened with the query: fresh modules read it at boot (bloomPieces takes the value from seasonLook).
    vi.resetModules();
    vi.stubGlobal('window', { location: { search: '?winterBeds=frost' } });
    let sl: typeof import('../src/world/seasonLook.js');
    try {
      sl = await import('../src/world/seasonLook.js');
    } finally {
      vi.unstubAllGlobals();
    }
    const bp = await import('../src/build/bloomPieces.js');
    const look = await import('../src/world/bloomLook.js');
    expect(sl.PAGE_WINTER_BEDS).toBe('frost');
    const frost = look.bloomPalette('bare', 'frost');
    expect(frost).toEqual(bloomPalette('bare', 'frost'));

    sl.setTownTemplates(town);
    try {
      const run = (phase: SeasonPhase, p: number) => {
        for (let i = 0; i < 100_000; i++) {
          sl.seasonLookFrame(phase, p);
          if (sl.seasonLookSnapshot().town.pending === null) return;
        }
        throw new Error('town step never completed');
      };
      run('deep_winter', 0.5);
      expect(sl.seasonLookSnapshot().town.stage).toBe('bare');
      const now = town.map((t) => colourHash(t.attribute.array));
      town.forEach((t, i) => expect(untaggedHash(t, t.attribute.array), t.key).toBe(untagged[i]));
      expect(now.some((h, i) => h !== mulch[i])).toBe(true);

      // The same table: a town bed range and a piece's bed vertex are the frost straw (channel ratios; each adds its own shade).
      const sq = town.find((t) => t.key === 'town_square:plant')!;
      const bed = sq.ranges.find((r) => r.tag === 'bedBloom')!;
      const townBed = sq.attribute.array.slice(bed.start * 3, bed.start * 3 + 3);
      const baked = new Float32Array(2 * 3).fill(0.5);
      const pieceBed = baked.slice();
      bp.recolourRanges(pieceBed, baked, [{ tag: 'bedBloom', start: 0, count: 2 }], 'bare'); // the page's look, by default
      const [sr, sg, sb] = sl.townPetalColour('bedBloom', 0, frost)!;
      expect(townBed[0]! / townBed[2]!).toBeCloseTo(sr / sb, 4);
      expect(townBed[1]! / townBed[2]!).toBeCloseTo(sg / sb, 4);
      expect(pieceBed[0]! / pieceBed[2]!).toBeCloseTo(sr / sb, 4);
      expect(pieceBed[1]! / pieceBed[2]!).toBeCloseTo(sg / sb, 4);

      // Every other stage is the default look exactly (each module from summer: the baked colours).
      for (const [phase, p] of [['late_winter', 0.5], ['spring', 0.3], ['autumn', 0.5]] as [SeasonPhase, number][]) {
        run('summer', 0.5);
        run(phase, p);
        const got = town.map((t) => colourHash(t.attribute.array));
        run('summer', 0.5);
        sl.setTownTemplates([]);
        setTownTemplates(town);
        runTo(phase, p);
        expect(town.map((t) => colourHash(t.attribute.array)), phase).toEqual(got);
        runTo('summer', 0.5);
        setTownTemplates([]);
        sl.setTownTemplates(town);
      }
      run('summer', 0.5);
      town.forEach((t) => expect(sl.seasonLookSnapshot().town.chunks[t.key]!.colour, t.key).toBe(AT_9B85599[t.key]![5]));
    } finally {
      sl.setTownTemplates([]);
      vi.resetModules();
    }
  });
});
