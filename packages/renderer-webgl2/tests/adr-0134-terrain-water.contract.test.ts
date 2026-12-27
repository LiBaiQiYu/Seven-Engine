import { describe, expect, it } from 'vitest';
import { GL_BUILT_IN_PROGRAM_SPECS } from '../src/gl-program-specs';
import { TERRAIN_SPLAT_FRAGMENT_SHADER } from '../src/terrain-splat-shader';
import { WATER_FRAGMENT_SHADER } from '../src/water-shader';

describe('ADR-0134 WebGL2 terrain splat & lit water shader parity', () => {
  it('declares LightsBlock UBO binding and shadow sampling in waterProgram', () => {
    expect(GL_BUILT_IN_PROGRAM_SPECS.waterProgram.lightsUbo).toBe(true);
    expect(WATER_FRAGMENT_SHADER).toContain('layout(std140) uniform LightsBlock');
    expect(WATER_FRAGMENT_SHADER).toContain('sampleCsmShadow(');
    expect(WATER_FRAGMENT_SHADER).toContain('sampleDirectionalShadow(');
    expect(WATER_FRAGMENT_SHADER).toContain('evaluateWaterDynamicLights(');
    expect(WATER_FRAGMENT_SHADER).toContain('u_reflectionTint');
    expect(WATER_FRAGMENT_SHADER).toContain('u_reflectionIntensity');
    expect(WATER_FRAGMENT_SHADER).toContain('u_shoreEdgeDarken');
    expect(WATER_FRAGMENT_SHADER).toContain('u_shoreDarkenWidth');
    expect(WATER_FRAGMENT_SHADER).toContain('u_flowMap');
    expect(WATER_FRAGMENT_SHADER).toContain('u_flowParams');
    expect(WATER_FRAGMENT_SHADER).toContain('u_canopyColorRough');
    expect(WATER_FRAGMENT_SHADER).toContain('u_submergedLightScatter');
    expect(WATER_FRAGMENT_SHADER).toContain('u_sunGlitterTurbidity');
    expect(WATER_FRAGMENT_SHADER).toContain('bgTransWeight');
    expect(WATER_FRAGMENT_SHADER).toContain('applyWorldOverlay(vec3(0.0), v_worldPos) * bgWeight');
  });

  it('declares layerTileAspect, shoreWetParams, and dualBiomeAtlas in TERRAIN_SPLAT_FRAGMENT_SHADER', () => {
    expect(TERRAIN_SPLAT_FRAGMENT_SHADER).toContain('uniform vec2 u_layerTileAspect;');
    expect(TERRAIN_SPLAT_FRAGMENT_SHADER).toContain('uniform vec3 u_shoreWetParams;');
    expect(TERRAIN_SPLAT_FRAGMENT_SHADER).toContain('uniform int u_dualBiomeAtlas;');
    expect(TERRAIN_SPLAT_FRAGMENT_SHADER).toContain('float shoreWet = 0.0;');
    expect(TERRAIN_SPLAT_FRAGMENT_SHADER).toContain('float effWet = max(wetMask, shoreWet);');
  });
});
