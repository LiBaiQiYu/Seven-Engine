import { describe, expect, it } from 'vitest';
import { WGSL_ENCODING, WGSL_TONEMAP } from '../src/wgsl-common';
import { WGSL_LIGHTING } from '../src/wgsl-lighting';
import { WGSL_PBR_SHADER } from '../src/wgsl-pbr';
import { WGSL_POST, packPostGradeUniforms } from '../src/wgsl-post';

describe('WebGPU Stages 1-4 shader contract (ADR-0122..0125)', () => {
  it('includes AgX, Khronos PBR Neutral, and grading uniform packing', () => {
    expect(WGSL_TONEMAP).toContain('fn toneMapAgx(');
    expect(WGSL_TONEMAP).toContain('fn toneMapNeutral(');
    expect(WGSL_ENCODING).toContain('u.encoding.x==3.0');
    expect(WGSL_ENCODING).toContain('u.encoding.x==4.0');
    expect(WGSL_POST).toContain('whiteBalance:vec4f');
    expect(WGSL_POST).toContain('gradeGamma:vec4f');

    const buf = new Float32Array(112);
    packPostGradeUniforms(buf, 96, {
      enabled: true,
      toneMapping: 'agx',
      exposure: 1,
      gamma: 2.2,
      contrast: 1,
      saturation: 1,
      vignette: 0,
      bloomEnabled: false,
      bloomThreshold: 1,
      bloomIntensity: 0,
      bloomRadius: 1,
      fxaaEnabled: false,
      whiteBalance: [1.1, 1.0, 0.9],
      lift: [0.01, 0, -0.01],
      gradeGamma: [1.05, 1.0, 0.95],
      gain: [1.2, 1.1, 1.0],
    });
    expect(buf[96]).toBeCloseTo(1.1);
    expect(buf[100]).toBeCloseTo(0.01);
    expect(buf[104]).toBeCloseTo(1.05);
    expect(buf[108]).toBeCloseTo(1.2);
  });

  it('declares extra directional lights, local shadow atlas binding 24, and voxel 3D texture bindings 25-26', () => {
    expect(WGSL_LIGHTING).toContain('extraDirMeta:vec4f');
    expect(WGSL_LIGHTING).toContain('@binding(24) var localShadowAtlas:texture_depth_2d');
    expect(WGSL_LIGHTING).toContain('@binding(25) var voxelOcclusionMap:texture_3d<f32>');
    expect(WGSL_LIGHTING).toContain('@binding(26) var voxelSampler:sampler');
    expect(WGSL_LIGHTING).toContain('fn sampleLocalShadow(');
    expect(WGSL_LIGHTING).toContain('fn evaluateVoxelIblOcclusion(');
    expect(WGSL_PBR_SHADER).toContain('evaluateVoxelIblOcclusion(pos,n,reflect(-v,n))');
  });
});
