import { describe, expect, it } from 'vitest';
import { Frustum, Matrix4, Vector3, degToRad } from '@ure/math';
import {
  SURFACE_STRAND_FLOATS,
  createDefaultEnvironment,
  createShaderExtension,
  packSurfaceStrand,
} from '@ure/renderer-core';
import { SurfaceStrandPass } from '../src/surface-strand-pass';
import { WebGpuResourceStore } from '../src/webgpu-resources';
import type { GpuDeviceLike, GpuRenderPassEncoderLike } from '../src/gpu-types';
import { WGSL_SURFACE_STRAND_SHADER, patchWgslStrandShader } from '../src/wgsl-surface-strand';

function makeCamera() {
  const position = new Vector3(0, 1, 3);
  const viewMatrix = new Matrix4().lookAt(position, Vector3.ZERO, Vector3.UP);
  const projectionMatrix = new Matrix4().perspective(degToRad(45), 16 / 9, 0.05, 50);
  const viewProjectionMatrix = new Matrix4().multiplyMatrices(projectionMatrix, viewMatrix);
  return {
    viewMatrix,
    projectionMatrix,
    viewProjectionMatrix,
    frustum: new Frustum().setFromViewProjection(viewProjectionMatrix),
    worldPosition: position,
    near: 0.05,
    far: 50,
  };
}

describe('SurfaceStrandPass WebGPU (ADR-0133)', () => {
  it('creates pipeline with vertex extension, caches instance buffer, draws 3 vertices × activeCount, and disposes cleanly', () => {
    const shaderCodes: string[] = [];
    const draws: Array<{ verts: number; instances: number }> = [];
    let bufferWrites = 0;
    const destroyed = { buffers: 0, textures: 0 };

    const device = {
      limits: { maxTextureDimension2D: 8192 },
      queue: {
        writeBuffer: () => {
          bufferWrites++;
        },
        writeTexture: () => {},
      },
      createShaderModule: (d: { code: string }) => {
        shaderCodes.push(d.code);
        return {};
      },
      createBuffer: (d: { size: number; label?: string }) => ({
        size: d.size,
        label: d.label,
        destroy: () => {
          destroyed.buffers++;
        },
      }),
      createTexture: () => ({
        createView: () => ({}),
        destroy: () => {
          destroyed.textures++;
        },
      }),
      createSampler: () => ({}),
      createBindGroup: () => ({}),
      createRenderPipeline: () => ({
        getBindGroupLayout: () => ({}),
      }),
    } as unknown as GpuDeviceLike;

    const passEnc = {
      setPipeline: () => {},
      setBindGroup: () => {},
      setVertexBuffer: () => {},
      draw: (verts: number, instances: number) => draws.push({ verts, instances }),
    } as unknown as GpuRenderPassEncoderLike;

    const store = new WebGpuResourceStore();
    const pass = new SurfaceStrandPass(device, store);
    const ext = createShaderExtension({
      id: 'test.wgsl-sway',
      wgsl: { vertexTransform: 'extWorldPos.y += u_ext[0].x;' },
    });
    const data = new Float32Array(8 * SURFACE_STRAND_FLOATS);
    for (let i = 0; i < 8; i++) {
      packSurfaceStrand(data, i, i * 0.1, 0, 0, 0.02, 0, 1, 0, 0.001, 0.1, 0.3, 0.05, 1.4);
    }
    const batch = {
      id: 'fuzz',
      instanceData: data,
      instanceCount: 8,
      shaderExtension: ext,
      version: 1,
    };
    const cam = makeCamera();
    const env = createDefaultEnvironment();

    pass.begin('bgra8unorm', true, true, true, 4);
    expect(
      pass.draw(passEnc, {
        batch,
        activeCount: 5,
        camera: cam,
        environment: env,
        viewportPhysicalHeight: 800,
        shadowMap: null,
        lightViewProjection: null,
        applyOutputEncoding: false,
      }),
    ).toBe(true);

    pass.begin('bgra8unorm', true, true, true, 4);
    expect(
      pass.draw(passEnc, {
        batch,
        activeCount: 8,
        camera: cam,
        environment: env,
        viewportPhysicalHeight: 800,
        shadowMap: null,
        lightViewProjection: null,
        applyOutputEncoding: false,
      }),
    ).toBe(true);

    expect(shaderCodes.length).toBe(1);
    expect(shaderCodes[0]).toContain('extWorldPos.y += u_ext[0].x;');
    expect(draws).toEqual([
      { verts: 3, instances: 5 },
      { verts: 3, instances: 8 },
    ]);
    // 1 instance upload + 2 uniform uploads
    expect(bufferWrites).toBe(3);
    expect(patchWgslStrandShader(WGSL_SURFACE_STRAND_SHADER, ext)).toContain(
      'extWorldPos.y += u_ext[0].x;',
    );

    pass.dispose();
    expect(destroyed.buffers).toBe(2); // 1 instance VBO + 1 uniform slot
    expect(destroyed.textures).toBe(1); // 1 empty depth texture
  });
});
