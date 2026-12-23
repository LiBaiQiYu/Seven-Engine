import { describe, expect, it } from 'vitest';
import { CapabilityRegistry, QUALITY_PRESETS, computeViewportMetrics } from '@ure/core';
import {
  Material,
  createDefaultEnvironment,
  meshToGpuMeshDesc,
  packMeshInstanceAnim,
  packMeshInstanceTRS,
  type InstancedMeshBatch,
} from '@ure/renderer-core';
import { Mesh, MeshPrimitive, createInterleavedVertexBuffer } from '@ure/geometry';
import { Frustum, Matrix4, Vector3, degToRad } from '@ure/math';
import { WebGPUBackend } from '../src';
import { WGSL_PBR_SHADER, WGSL_SHADOW_DEPTH_SHADER } from '../src/wgsl-shaders';
import { createMockWebGpuDevice } from './mock-device';

function createCamera() {
  const position = new Vector3(0, 4, 9);
  const viewMatrix = new Matrix4().lookAt(position, Vector3.ZERO, Vector3.UP);
  const projectionMatrix = new Matrix4().perspective(degToRad(50), 16 / 9, 0.1, 100);
  const viewProjectionMatrix = new Matrix4().multiplyMatrices(projectionMatrix, viewMatrix);
  return {
    viewMatrix,
    projectionMatrix,
    viewProjectionMatrix,
    frustum: new Frustum().setFromViewProjection(viewProjectionMatrix),
    worldPosition: position,
    near: 0.1,
    far: 100,
  };
}

describe('WebGPU instanced VAT skinning (ADR-0130)', () => {
  it('selects vs_instanced_vat / vs_shadow_instanced_vat and binds @group(1) @binding(1) cleanly', () => {
    const { device, context, spy } = createMockWebGpuDevice();
    const vertexEntries: string[] = [];
    const groupBindings: number[][] = [];
    const origPipe = device.createRenderPipeline.bind(device);
    device.createRenderPipeline = (desc) => {
      vertexEntries.push(desc.vertex.entryPoint);
      return origPipe(desc);
    };
    const origBind = device.createBindGroup.bind(device);
    device.createBindGroup = (desc) => {
      groupBindings.push(desc.entries.map((e) => e.binding));
      return origBind(desc);
    };

    const backend = new WebGPUBackend({ device, context });
    backend.initialize(new CapabilityRegistry());

    const prim = new MeshPrimitive({
      id: 'vat.prim',
      vertices: createInterleavedVertexBuffer(
        [0, 0, 0, 1, 0, 0, 0, 1, 0],
        [0, 0, 1, 0, 0, 1, 0, 0, 1],
        [0, 0, 1, 0, 0, 1],
      ),
      indices: new Uint16Array([0, 1, 2]),
      skinning: {
        joints: new Uint16Array(12),
        weights: new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]),
      },
    });
    const mesh = backend.createMesh(meshToGpuMeshDesc(new Mesh('vat.mesh', 'vat', [prim])));
    const vatTex = backend.createTexture({
      id: 'vat.tex',
      width: 6,
      height: 4,
      format: 'rgba16f',
      minFilter: 'nearest',
      magFilter: 'nearest',
      wrapS: 'clamp-to-edge',
      wrapT: 'clamp-to-edge',
      generateMipmaps: false,
      data: new Uint16Array(6 * 4 * 4),
    });
    const shadowMap = backend.createShadowMap('vat.shadow', 256);

    const instanceData = new Float32Array(2 * 20);
    packMeshInstanceTRS(instanceData, 0, { x: -1, y: 0, z: 0 }, 0, 1, 1, 1);
    packMeshInstanceTRS(instanceData, 1, { x: 1, y: 0, z: 0 }, 0, 1, 1, 1);
    const animData = new Float32Array(2 * 4);
    packMeshInstanceAnim(animData, 0, 0, 1, 0.25);
    packMeshInstanceAnim(animData, 1, 2, 3, 0.5);

    const batch: InstancedMeshBatch = {
      id: 'creeps-vat',
      mesh,
      material: new Material({ id: 'creep.mat', shadingModel: 'pbr' }),
      instanceData,
      instanceCount: 2,
      vatTexture: vatTex,
      animData,
      version: 1,
    };
    const cam = createCamera();
    const env = createDefaultEnvironment();

    const vp = computeViewportMetrics(
      { logicalWidth: 800, logicalHeight: 450, devicePixelRatio: 1 },
      QUALITY_PRESETS.balanced,
    );
    backend.beginShadowPass(shadowMap);
    backend.drawInstancedShadowCasters({
      batch,
      lightViewProjection: cam.viewProjectionMatrix,
      environment: env,
    });
    backend.endShadowPass();

    backend.beginFrame(vp, { clearColor: true, color: env.clearColor, clearDepth: true });
    backend.drawInstancedMesh({
      batch,
      camera: cam,
      environment: env,
      shadowMap,
      lightViewProjection: cam.viewProjectionMatrix,
      applyOutputEncoding: false,
    });
    backend.endFrame();

    expect(vertexEntries).toContain('vs_shadow_instanced_vat');
    expect(vertexEntries).toContain('vs_instanced_vat');
    expect(groupBindings.some((b) => b.length === 1 && b[0] === 1)).toBe(true);
    expect(spy.drawIndexedCalls).toBe(2);

    // Unused helper sanity check keeps import clean.
    expect(new Mesh('check', 'check', [prim]).totalTriangleCount).toBe(1);
    expect(WGSL_PBR_SHADER).toContain('vs_instanced_vat');
    expect(WGSL_SHADOW_DEPTH_SHADER).toContain('vs_shadow_instanced_vat');

    backend.dispose();
    expect(spy.liveBuffers.size).toBe(0);
    expect(spy.liveTextures.size).toBe(0);
  });
});
