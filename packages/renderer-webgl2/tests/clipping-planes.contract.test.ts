import { describe, expect, it, vi } from 'vitest';
import { Material, createClippingPlane } from '@ure/renderer-core';
import { CLIPPING_PLANES_CHUNK, uploadClippingUniforms } from '../src/gl-clipping';
import { FEATHER_FRAGMENT_SHADER } from '../src/feather-fragment-shader';
import { PBR_FRAGMENT_SHADER } from '../src/pbr-shader';
import { SHADOW_DEPTH_FRAGMENT_SHADER } from '../src/postprocess-shaders';
import { LIT_BASIC_FRAGMENT_SHADER, UNLIT_FRAGMENT_SHADER } from '../src/shaders';
import { TERRAIN_SPLAT_FRAGMENT_SHADER } from '../src/terrain-splat-shader';

describe('WebGL2 local clipping planes contract (ADR-0113)', () => {
  it('wires CLIPPING_PLANES_CHUNK into all built-in fragment and shadow shaders', () => {
    expect(CLIPPING_PLANES_CHUNK).toContain('uniform int u_clipPlaneCount;');
    expect(CLIPPING_PLANES_CHUNK).toContain('uniform vec4 u_clipPlanes[4];');
    for (const src of [
      PBR_FRAGMENT_SHADER,
      UNLIT_FRAGMENT_SHADER,
      LIT_BASIC_FRAGMENT_SHADER,
      FEATHER_FRAGMENT_SHADER,
      TERRAIN_SPLAT_FRAGMENT_SHADER,
      SHADOW_DEPTH_FRAGMENT_SHADER,
    ]) {
      expect(src).toContain('isClippedByPlanes(v_worldPos)');
      expect(src).toContain('uniform vec4 u_clipPlanes[4];');
    }
  });

  it('uploads active clipping plane uniforms and honors clipShadows: false', () => {
    const countCalls: number[] = [];
    const vecCalls: Float32Array[] = [];
    const locs = { count: { id: 1 }, planes: { id: 2 } };
    const gl = {
      getUniformLocation: vi.fn((_p: object, name: string) =>
        name === 'u_clipPlaneCount' ? locs.count : name === 'u_clipPlanes[0]' ? locs.planes : null,
      ),
      uniform1i: vi.fn((_loc: object, v: number) => countCalls.push(v)),
      uniform4fv: vi.fn((_loc: object, data: Float32Array) =>
        vecCalls.push(new Float32Array(data)),
      ),
    } as unknown as WebGL2RenderingContext;

    const prog = {
      id: 'pbr',
      program: { p: 1 },
      uniforms: new Map(),
      samplerUnits: new Map(),
      lastOverlayFrameId: -1,
      lastSkinEnabled: -1,
    };
    const scratch = new Float32Array(16);
    const mat = new Material({
      id: 'clipped',
      clippingPlanes: [createClippingPlane(0, -1, 0, 0.75), createClippingPlane(1, 0, 0, -0.25)],
      clipShadows: false,
    });

    uploadClippingUniforms(gl, prog, mat, scratch, false);
    expect(countCalls).toEqual([2]);
    expect(vecCalls).toHaveLength(1);
    expect(Array.from(vecCalls[0]?.slice(0, 8) ?? [])).toEqual([0, -1, 0, 0.75, 1, 0, 0, -0.25]);

    // Shadow pass respects clipShadows: false
    uploadClippingUniforms(gl, prog, mat, scratch, true);
    expect(countCalls).toEqual([2, 0]);
    expect(vecCalls).toHaveLength(1);

    // Null material clears count to 0
    uploadClippingUniforms(gl, prog, null, scratch, false);
    expect(countCalls).toEqual([2, 0, 0]);
  });
});
