import { ShaderChunk } from 'three';
import { describe, expect, it } from 'vitest';
import { DIR_SHADOW, LIGHTS_BEGIN } from '../src/world/Terrain.js';

// Brief MF's seabed shadow fade rewrites one line of three.js's lights_fragment_begin chunk by an exact
// string match; a three.js upgrade that rewords it would silently bring the dark patch back.
describe('terrain seabed shadow fade', () => {
  it("matches three.js's directional shadow line exactly once and replaces it", () => {
    expect(ShaderChunk.lights_fragment_begin.split(DIR_SHADOW).length - 1).toBe(1);
    expect(LIGHTS_BEGIN).not.toContain(DIR_SHADOW);
    expect(LIGHTS_BEGIN).toContain('smoothstep( -0.45, 0.0, vWPos.y )');
  });
});
