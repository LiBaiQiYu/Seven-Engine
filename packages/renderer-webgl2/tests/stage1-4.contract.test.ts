import { describe, expect, it } from 'vitest';
import { LIGHTS_UBO_CHUNK } from '../src/gl-lights-ubo';
import { PBR_FRAGMENT_SHADER } from '../src/pbr-shader';
import { POSTPROCESS_FRAGMENT_SHADER } from '../src/postprocess-shaders';
import { OUTPUT_ENCODING_CHUNK } from '../src/shader-chunks';
import { TERRAIN_SPLAT_FRAGMENT_SHADER } from '../src/terrain-splat-shader';

describe('WebGL2 Stages 1-4 shader contract (ADR-0122..0125)', () => {
  it('includes AgX and Khronos PBR Neutral tone mapping and grading uniforms', () => {
    expect(OUTPUT_ENCODING_CHUNK).toContain('vec3 toneMapAgx(');
    expect(OUTPUT_ENCODING_CHUNK).toContain('vec3 toneMapNeutral(');
    expect(POSTPROCESS_FRAGMENT_SHADER).toContain('u_whiteBalance');
    expect(POSTPROCESS_FRAGMENT_SHADER).toContain('u_lift');
    expect(POSTPROCESS_FRAGMENT_SHADER).toContain('u_gradeGamma');
    expect(POSTPROCESS_FRAGMENT_SHADER).toContain('u_gain');
  });

  it('declares extra directional lights, local shadow atlas, and voxel UBO blocks', () => {
    expect(LIGHTS_UBO_CHUNK).toContain('u_extraDirMeta');
    expect(LIGHTS_UBO_CHUNK).toContain('u_localShadowVP[MAX_LOCAL_SHADOW_TILES]');
    expect(LIGHTS_UBO_CHUNK).toContain('sampleLocalShadowTile');
    expect(LIGHTS_UBO_CHUNK).toContain('u_voxelBoundsMin');
    // Crucial: sampler3D must NOT be in LIGHTS_UBO_CHUNK (terrain splat uses unit 7 for sampler2D).
    expect(LIGHTS_UBO_CHUNK).not.toContain('u_voxelOcclusionMap');
    expect(TERRAIN_SPLAT_FRAGMENT_SHADER).not.toContain('u_voxelOcclusionMap');
    expect(PBR_FRAGMENT_SHADER).toContain('u_voxelOcclusionMap');
    expect(PBR_FRAGMENT_SHADER).toContain('evaluateVoxelIblOcclusion');
  });
});
