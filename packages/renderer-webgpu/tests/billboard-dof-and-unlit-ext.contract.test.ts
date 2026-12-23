import { describe, expect, it, vi } from 'vitest';
import { Frustum, Matrix4 } from '@ure/math';
import { createDefaultEnvironment, createShaderExtension } from '@ure/renderer-core';
import { BillboardPass } from '../src/billboard-pass';
import { BILLBOARD_UNIFORM_FLOATS, packBillboardUniforms } from '../src/billboard-uniforms';
import type { GpuDeviceLike } from '../src/gpu-types';
import { patchWgslPbrShader } from '../src/shader-ext-wgsl';
import { WebGpuResourceStore } from '../src/webgpu-resources';
import { WGSL_BILLBOARD } from '../src/wgsl-billboard';
import { WGSL_PBR_SHADER } from '../src/wgsl-pbr';

describe('WebGPU billboard DOF bokeh, depthWrite & unlit shader ext (ADR-0121)', () => {
  it('injects fragmentSurface into the WGSL unlit branch cleanly', () => {
    const ext = createShaderExtension({
      id: 'test.wgsl-unlit',
      wgsl: {
        fragmentHeader: 'fn testTint(v: f32) -> f32 { return v * 0.25; }',
        fragmentSurface: 'extAlbedo = vec3f(testTint(1.0)); extEmissive = vec3f(0.0);',
      },
    });
    const patched = patchWgslPbrShader(WGSL_PBR_SHADER, ext);
    expect(patched).toContain('fn testTint(v: f32)');
    expect(patched).toContain('unlitAlbedo=extAlbedo;');
    expect(patched).not.toContain('/*__URE_EXT_UNLIT_FS_HOOK__*/');
  });

  it('packs DOF bokeh uniforms and compiles separate depthWrite pipelines with prewarm hit', async () => {
    expect(WGSL_BILLBOARD).toContain('dof:vec4f,viewRow2:vec4f,dofScale:vec4f');
    const env = createDefaultEnvironment();
    env.postProcess.dofEnabled = true;
    env.postProcess.dofFocusDistance = 3.2;
    env.postProcess.dofFocusRange = 0.48;
    env.postProcess.dofMaxBlur = 14;
    const dst = new Float32Array(BILLBOARD_UNIFORM_FLOATS);
    const len = packBillboardUniforms(
      dst,
      {
        batch: {
          id: 'motes',
          instanceData: new Float32Array(12),
          instanceCount: 1,
          blendMode: 'additive',
          bokeh: true,
          bokehMinPixels: 1.4,
          alphaCutoff: 0.12,
        },
        camera: {
          viewMatrix: new Matrix4(),
          projectionMatrix: new Matrix4(),
          viewProjectionMatrix: new Matrix4(),
          frustum: new Frustum(),
          worldPosition: { x: 0, y: 0, z: 3 },
          near: 0.1,
          far: 100,
        },
        environment: env,
        applyOutputEncoding: false,
        viewportPhysicalWidth: 800,
        viewportPhysicalHeight: 600,
      },
      false,
    );
    expect(len).toBe(68);
    expect(dst[56]).toBeCloseTo(3.2);
    expect(dst[57]).toBeCloseTo(0.48);
    expect(dst[58]).toBeCloseTo(14);
    expect(dst[59]).toBeCloseTo(1.4);
    expect(dst[64]).toBeCloseTo(300);
    expect(dst[65]).toBeCloseTo(0.12);
    expect(dst[66]).toBe(1);

    const depthStates: boolean[] = [];
    const createRenderPipeline = vi.fn(
      (desc: Parameters<GpuDeviceLike['createRenderPipeline']>[0]) => {
        depthStates.push(Boolean(desc.depthStencil?.depthWriteEnabled));
        return { getBindGroupLayout: () => ({}) };
      },
    );
    const device = {
      limits: { maxTextureDimension2D: 4096 },
      createShaderModule: () => ({}),
      createTexture: () => ({ width: 1, height: 1, createView: () => ({}), destroy: () => {} }),
      createSampler: () => ({}),
      createBuffer: (d: { size: number }) => ({ size: d.size, destroy: () => {} }),
      createBindGroup: () => ({}),
      createRenderPipeline,
      createRenderPipelineAsync: async (d: Parameters<GpuDeviceLike['createRenderPipeline']>[0]) =>
        createRenderPipeline(d),
      queue: { writeBuffer: vi.fn(), writeTexture: vi.fn(), submit: vi.fn() },
    } as unknown as GpuDeviceLike;

    const pass = new BillboardPass(device, new WebGpuResourceStore());
    const res = await pass.prewarmEntry(
      {
        ribbon: false,
        blendMode: 'alpha',
        shadingMode: 'standard',
        stretched: false,
        aligned: false,
        softParticles: false,
        depthWrite: true,
      },
      'rgba16float',
      true,
      false,
      4,
      false,
      () => false,
    );
    expect(res).toBe('compiled');
    expect(depthStates).toEqual([true]);

    const enc = {
      setPipeline: vi.fn(),
      setBindGroup: vi.fn(),
      setVertexBuffer: vi.fn(),
      draw: vi.fn(),
      end: vi.fn(),
    };
    pass.begin('rgba16float', true, false, true, 4);
    pass.draw(enc as unknown as Parameters<BillboardPass['draw']>[0], {
      batch: {
        id: 'down',
        instanceData: new Float32Array(12),
        instanceCount: 1,
        blendMode: 'alpha',
        depthWrite: true,
        alphaCutoff: 0.12,
      },
      camera: {
        viewMatrix: new Matrix4(),
        projectionMatrix: new Matrix4(),
        viewProjectionMatrix: new Matrix4(),
        frustum: new Frustum(),
        worldPosition: { x: 0, y: 0, z: 3 },
        near: 0.1,
        far: 100,
      },
      environment: env,
      applyOutputEncoding: false,
    });
    // Zero extra sync pipeline compilations after prewarm with matching depthWrite flag
    expect(createRenderPipeline).toHaveBeenCalledTimes(1);
    pass.dispose();
  });
});
