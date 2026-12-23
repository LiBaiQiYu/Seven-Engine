import { describe, expect, it } from 'vitest';
import { Material, createDefaultEnvironment } from '@ure/renderer-core';
import { Frustum, Matrix3, Matrix4 } from '@ure/math';
import type { GpuDeviceLike } from '../src/gpu-types';
import { buildMeshBindGroupEntries, createFallbackCubemap } from '../src/mesh-cubemap';
import { packMeshPassUniforms } from '../src/mesh-pass-pack';
import { MeshTexture } from '../src/mesh-texture';
import { createFallbackTexture3D } from '../src/texture3d';
import { FULL_MESH_FLOATS } from '../src/mesh-uniforms';
import { WGSL_PBR_SHADER } from '../src/wgsl-pbr';

describe('WebGPU alphaMap & useVertexAlpha contract (ADR-0118)', () => {
  it('binds alphaMap at 22/23 and sets transition flags 128 and 256', () => {
    expect(WGSL_PBR_SHADER).toContain('@group(0) @binding(22) var alphaMap: texture_2d<f32>;');
    expect(WGSL_PBR_SHADER).toContain('@group(0) @binding(23) var alphaSampler: sampler;');
    expect(WGSL_PBR_SHADER).toContain('&128u');
    expect(WGSL_PBR_SHADER).toContain('&256u');

    const device = {
      limits: { maxTextureDimension2D: 4096 },
      createTexture: () => ({ width: 1, height: 1, createView: () => ({}), destroy: () => {} }),
      createSampler: () => ({}),
      queue: { writeTexture: () => {}, writeBuffer: () => {}, submit: () => {} },
    } as unknown as GpuDeviceLike;

    const dummyTex = new MeshTexture(device, {
      id: 'dummy',
      width: 1,
      height: 1,
      data: new Uint8Array([255, 255, 255, 255]),
    });
    const alphaTex = new MeshTexture(device, {
      id: 'alpha',
      width: 1,
      height: 1,
      data: new Uint8Array([255, 128, 255, 255]),
    });
    const entries = buildMeshBindGroupEntries({
      buffer: {},
      distortion: false,
      lens: false,
      terrain: false,
      depthSampler: {},
      sceneSampler: {},
      scene: null,
      shadow: {},
      localShadow: {},
      base: dummyTex,
      mr: dummyTex,
      ao: dummyTex,
      emission: dummyTex,
      alpha: alphaTex,
      normal: null,
      overlay: null,
      height: null,
      probes: null,
      lightsBuffer: {},
      cube: createFallbackCubemap(device),
      brdfView: {},
      voxelTex: createFallbackTexture3D(device),
    });
    expect(entries.find((e) => e.binding === 22)?.resource).toBe(alphaTex.view);
    expect(entries.find((e) => e.binding === 23)?.resource).toBe(alphaTex.sampler);

    const scratch = new Float32Array(FULL_MESH_FLOATS);
    const mat = new Material({
      id: 'alpha-test',
      shadingModel: 'unlit',
      alphaMap: { id: 'a', width: 2, height: 2 },
      useVertexAlpha: true,
    });
    packMeshPassUniforms({
      scratch,
      command: {
        mesh: { id: 'm', primitiveCount: 1, triangleCount: 1, vertexCount: 3 },
        primitiveIndex: 0,
        material: mat,
        modelMatrix: new Matrix4(),
        normalMatrix: new Matrix3(),
        camera: {
          viewMatrix: new Matrix4(),
          projectionMatrix: new Matrix4(),
          viewProjectionMatrix: new Matrix4(),
          frustum: new Frustum(),
          worldPosition: { x: 0, y: 0, z: 3 },
          near: 0.1,
          far: 100,
        },
        environment: createDefaultEnvironment(),
        shadowMap: null,
        lightViewProjection: null,
        applyOutputEncoding: false,
      },
      hasShadowMap: false,
      terrain: null,
      distortion: false,
      lens: false,
      optical: false,
      scene: null,
      sceneDepth: null,
      normal: null,
      overlay: null,
      pom: null,
      height: null,
      base: dummyTex,
      emission: dummyTex,
      fallback: dummyTex,
    });
    const flags = scratch[159] ?? 0;
    expect(flags & 128).toBe(128);
    expect(flags & 256).toBe(256);
  });
});
