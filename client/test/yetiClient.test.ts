/**
 * Brief YT: the snow yeti on the client.
 *  - targeting: the yeti is a third candidate after things and players (score d × (1 − bias × facing) + 0.8):
 *    at the same spot a thing wins over a player, a player over the yeti; the yeti only wins alone or
 *    clearly nearer;
 *  - its label is a creature label (`data-kind="creature"`), never a player's, and comes after every person
 *    in the label priority (players' labels win overlaps);
 *  - the model's tier budgets: high ≤ 900 triangles in two meshes (body + waving arm), phone ≤ 500 in one;
 *  - the lazy mount: never in the first frame, never while absent, on phones not before PHONE_DELAY_MS;
 *  - the pose from a payload (the same leg gives the same pose at the same server time).
 */
import { describe, expect, it } from 'vitest';
import { yetiAbsentPayload, type YetiPayload } from '@elsewhere/shared';
import { PLAYER_SCORE_BONUS, YETI_SCORE_BONUS, YETI_TARGET_ID, YETI_TARGET_RADIUS, chooseTarget, targetScore } from '../src/player/interaction.js';
import { labelKindOf, labelPriority } from '../src/game/WorldOverlay.js';
import { YETI_TRIANGLES, buildFootprintGeometry, buildYetiGeometry, triangleCount } from '../src/world/yetiMesh.js';
import { yetiMountGate } from '../src/world/Yeti.js';
import { PHONE_DELAY_MS } from '../src/world/Snowfall.js';
import { yetiNowFrom } from '../src/net/yeti.js';

describe('targeting order: thing > player > yeti', () => {
  it('at the same distance and facing, a thing beats a player beats the yeti', () => {
    const thing = targetScore(2, 1);
    const player = targetScore(2, 1, PLAYER_SCORE_BONUS);
    const yeti = targetScore(2, 1, YETI_SCORE_BONUS);
    expect(thing).toBeLessThan(player);
    expect(player).toBeLessThan(yeti);
    expect(chooseTarget(thing, player, yeti)).toBe('interactable');
    expect(chooseTarget(Infinity, player, yeti)).toBe('player');
    expect(chooseTarget(Infinity, Infinity, yeti)).toBe('yeti');
    expect(chooseTarget(Infinity, Infinity, Infinity)).toBe('none');
  });

  it('ties go to the thing, then the player', () => {
    expect(chooseTarget(1, 1, 1)).toBe('interactable');
    expect(chooseTarget(Infinity, 1, 1)).toBe('player');
  });

  it('the yeti wins only when clearly nearer', () => {
    // A thing 2 m away to the side vs the yeti 1 m ahead.
    expect(chooseTarget(targetScore(2, 0), Infinity, targetScore(1, 1, YETI_SCORE_BONUS))).toBe('yeti');
    // The yeti 1 m nearer than a thing straight ahead still loses (its handicap).
    expect(chooseTarget(targetScore(2, 1), Infinity, targetScore(1.5, 1, YETI_SCORE_BONUS))).toBe('interactable');
  });

  it('constants: targeting within 10 m, a handicap of 0.8 over a player’s 0.5, prompt id "yeti"', () => {
    expect(YETI_TARGET_RADIUS).toBe(10);
    expect(YETI_SCORE_BONUS).toBe(0.8);
    expect(PLAYER_SCORE_BONUS).toBe(0.5);
    expect(YETI_TARGET_ID).toBe('yeti');
  });
});

describe('the creature label', () => {
  it('kind creature → data-kind "creature"; players and self wear player tags, keepers npc', () => {
    expect(labelKindOf('creature')).toBe('creature');
    expect(labelKindOf('player')).toBe('player');
    expect(labelKindOf('self')).toBe('player');
    expect(labelKindOf('npc')).toBe('npc');
  });

  it('creatures sort after every person, even when nearer or "speaking"', () => {
    const list = [
      { id: 'yeti', kind: 'creature' as const, dist: 1, speaking: true },
      { id: 'far', kind: 'player' as const, dist: 14, speaking: false },
      { id: 'keeper', kind: 'npc' as const, dist: 9, speaking: false },
      { id: 'near', kind: 'player' as const, dist: 3, speaking: false },
    ];
    list.sort(labelPriority);
    expect(list.map((a) => a.id)).toEqual(['near', 'keeper', 'far', 'yeti']);
  });
});

describe('model budgets', () => {
  it('high: body + arm ≤ 900 triangles (two meshes); phone: one mesh ≤ 500', () => {
    const hi = buildYetiGeometry('high');
    expect(hi.arm).not.toBeNull();
    const hiTris = triangleCount(hi.body) + triangleCount(hi.arm!);
    expect(hiTris).toBeLessThanOrEqual(YETI_TRIANGLES.high);
    expect(hiTris).toBeGreaterThan(300); // a real model, not a box
    const ph = buildYetiGeometry('phone');
    expect(ph.arm).toBeNull();
    expect(triangleCount(ph.body)).toBeLessThanOrEqual(YETI_TRIANGLES.phone);
    expect(triangleCount(ph.body)).toBeGreaterThan(200);
    // Vertex colours (the existing solidMaterial) — no textures, no new material.
    expect(hi.body.attributes.color).toBeDefined();
    expect(ph.body.attributes.color).toBeDefined();
  });

  it('feet on the ground: the model stands on y = 0 and is about 2.5 m tall', () => {
    for (const tier of ['high', 'phone'] as const) {
      const g = buildYetiGeometry(tier).body;
      g.computeBoundingBox();
      const bb = g.boundingBox!;
      expect(bb.min.y).toBeGreaterThanOrEqual(-0.02);
      expect(bb.min.y).toBeLessThan(0.05);
      expect(bb.max.y).toBeGreaterThan(2.3);
      expect(bb.max.y).toBeLessThan(2.8);
      // The face is on +Z (the facing direction): the mask reaches further forward than the back.
      expect(bb.max.z).toBeGreaterThan(-bb.min.z);
    }
  });

  it('phone: the wave pose is the same one mesh with the right arm raised above the head (same triangles)', () => {
    const ph = buildYetiGeometry('phone');
    expect(ph.wave).not.toBeNull();
    expect(buildYetiGeometry('high').wave).toBeNull();
    expect(triangleCount(ph.wave!)).toBe(triangleCount(ph.body));
    ph.body.computeBoundingBox();
    ph.wave!.computeBoundingBox();
    const rest = ph.body.boundingBox!;
    const wave = ph.wave!.boundingBox!;
    // The hand goes up past the head on the right (+X) side; the left side is unchanged.
    expect(wave.max.y).toBeGreaterThan(rest.max.y + 0.15);
    expect(wave.min.x).toBeCloseTo(rest.min.x, 5);
    expect(wave.min.y).toBeCloseTo(rest.min.y, 5);
  });

  it('a footprint is a small flat shape', () => {
    const f = buildFootprintGeometry();
    f.computeBoundingBox();
    expect(f.boundingBox!.max.y - f.boundingBox!.min.y).toBeLessThan(0.05);
    expect(triangleCount(f)).toBeLessThanOrEqual(40);
  });
});

describe('the lazy mount', () => {
  it('never in the first frame, never while absent, phones wait PHONE_DELAY_MS', () => {
    expect(PHONE_DELAY_MS).toBe(8000);
    expect(yetiMountGate({ tier: 'high', present: true, msSinceFirstFrame: null })).toBe('first-frame');
    expect(yetiMountGate({ tier: 'high', present: true, msSinceFirstFrame: 0 })).toBe('first-frame');
    expect(yetiMountGate({ tier: 'high', present: false, msSinceFirstFrame: 20 })).toBe('absent');
    expect(yetiMountGate({ tier: 'high', present: true, msSinceFirstFrame: 20 })).toBe('open');
    expect(yetiMountGate({ tier: 'phone', present: true, msSinceFirstFrame: 7999 })).toBe('too-soon');
    expect(yetiMountGate({ tier: 'phone', present: true, msSinceFirstFrame: 8000 })).toBe('open');
    expect(yetiMountGate({ tier: 'safe', present: true, msSinceFirstFrame: 5000 })).toBe('too-soon');
  });
});

describe('pose from the server leg', () => {
  const leg: YetiPayload = {
    phase: 'roaming',
    fromX: 0,
    fromZ: 0,
    toX: 13,
    toZ: 0,
    startAt: 1000,
    endAt: 11000,
    yaw: Math.PI / 2,
    mood: 'walk',
    moodSeq: 3,
    moodUntil: 0,
    serverTime: 1000,
  };

  it('absent → null; the same leg gives the same pose at the same server time', () => {
    expect(yetiNowFrom(null, 0)).toBeNull();
    expect(yetiNowFrom(yetiAbsentPayload(5), 5)).toBeNull();
    const a = yetiNowFrom(leg, 6000)!;
    const b = yetiNowFrom({ ...leg, serverTime: 5000 }, 6000)!;
    expect(a.x).toBeCloseTo(6.5, 5);
    expect(a.moving).toBe(true);
    expect(b.x).toBeCloseTo(a.x, 9);
    expect(b.z).toBeCloseTo(a.z, 9);
    const end = yetiNowFrom(leg, 20000)!;
    expect(end.x).toBeCloseTo(13, 5);
    expect(end.moving).toBe(false);
    expect(end.emergence).toBe(1);
  });
});
