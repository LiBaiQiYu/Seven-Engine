import { describe, expect, it } from 'vitest';
import { CapabilityRegistry, computeViewportMetrics, QUALITY_PRESETS } from '@ure/core';
import {
  Mesh,
  MeshPrimitive,
  createBoxGeometry,
  createExtendedVertexBuffer,
  generateTangents,
} from '@ure/geometry';
import { Frustum, Matrix4, Vector3 } from '@ure/math';
import {
  ForwardRenderer,
  Material,
  MESH_INSTANCE_FLOATS,
  meshToGpuMeshDesc,
  packMeshInstance,
  packMeshInstanceEmissive,
} from '@ure/renderer-core';
import { WebGPUBackend } from '@ure/renderer-webgpu';
import { meshLayout } from '../src/mesh-pipeline';
import { createMockWebGpuDevice } from './mock-device';

function makeQuadPrim(opts: { tangent?: boolean; color?: boolean; uv1?: boolean }, id: string) {
  const positions = new Float32Array([0, 0, -3, 1, 0, -3, 1, 1, -3, 0, 1, -3]);
  const normals = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]);
  const uvs = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]);
  const indices = new Uint16Array([0, 1, 2, 0, 2, 3]);
  const tangents = opts.tangent
    ? generateTangents(createExtendedVertexBuffer({ positions, normals, uvs }), indices)
    : undefined;
  const colors = opts.color
    ? new Float32Array([1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1, 1, 1, 1, 1, 1])
    : undefined;
  const uv1 = opts.uv1 ? new Float32Array([0, 0, 0.5, 0, 0.5, 0.5, 0, 0.5]) : undefined;
  const vertices = createExtendedVertexBuffer({ positions, normals, uvs, tangents, colors, uv1 });
  return new MeshPrimitive({ id, vertices, indices });
}

describe('WebGPU Full backend extended vertex attributes (TANGENT / COLOR_0 / TEXCOORD_1)', () => {
  it('isolates grass layout from locations 3/4 and keeps default path untouched when absent', () => {
    const plainPrim = createBoxGeometry().primitives[0];
    if (!plainPrim) throw new Error('Missing box primitive');
    const plainDesc = meshToGpuMeshDesc(new Mesh('plain', 'plain', [plainPrim])).primitives[0];
    if (!plainDesc) throw new Error('Missing plain desc');
    const plainLayout = meshLayout(plainDesc);
    expect(plainLayout?.static.entry).toBe('vs_main');
    expect(plainLayout?.static.ext).toBeUndefined();
    expect(plainLayout?.needsDefaults).toBe(false);

    const extPrim = makeQuadPrim({ tangent: true, color: true, uv1: true }, 'ext');
    const extDesc = meshToGpuMeshDesc(new Mesh('ext', 'ext', [extPrim])).primitives[0];
    if (!extDesc) throw new Error('Missing ext desc');
    const extLayout = meshLayout(extDesc);
    expect(extLayout?.static.entry).toBe('vs_main_ext');
    expect(extLayout?.skinned.entry).toBe('vs_skinned_ext');
    expect(extLayout?.instanced.entry).toBe('vs_instanced_ext');
    expect(extLayout?.instancedEmissive.entry).toBe('vs_instanced_emissive_ext');
    expect(extLayout?.static.ext).toEqual({ color: 1, tangent: 1, uv1: 1 });
    expect(extLayout?.needsDefaults).toBe(false);
    expect(extLayout?.static.buffers[0]?.attributes.map((a) => a.shaderLocation)).toEqual([
      0, 1, 2, 3, 4, 12,
    ]);
    // Grass keeps base slot [0, 1, 2] + blade slot [3, 4] with zero collision.
    expect(extLayout?.grass.buffers[0]?.attributes.map((a) => a.shaderLocation)).toEqual([0, 1, 2]);
    expect(extLayout?.grass.buffers[1]?.attributes.map((a) => a.shaderLocation)).toEqual([3, 4]);
  });

  it('allocates 16-byte default buffer and supplies WGSL override constants for partial streams', () => {
    const { device, context, spy } = createMockWebGpuDevice();
    const seenPipelines: {
      entry: string;
      constants: Record<string, number> | undefined;
      locs: number[];
    }[] = [];
    const origCreatePipe = device.createRenderPipeline.bind(device);
    device.createRenderPipeline = (desc) => {
      seenPipelines.push({
        entry: desc.vertex.entryPoint,
        constants: desc.vertex.constants,
        locs: desc.vertex.buffers.flatMap((b) => b.attributes.map((a) => a.shaderLocation)),
      });
      return origCreatePipe(desc);
    };
    const defaultSizes: number[] = [];
    const origCreateBuf = device.createBuffer.bind(device);
    device.createBuffer = (desc) => {
      if (desc.label === 'ure.default-attributes') defaultSizes.push(desc.size);
      return origCreateBuf(desc);
    };

    const backend = new WebGPUBackend({ device, context });
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);
    renderer.environment.sky.enabled = false;
    renderer.environment.postProcess.enabled = false;
    renderer.environment.shadows.enabled = false;

    const basePrim = makeQuadPrim({ tangent: true }, 'tan-only');
    const tanOnlyMesh = renderer.uploadMesh(new Mesh('tan-only', 'tan-only', [basePrim]));

    const joints = new Uint16Array(basePrim.vertexCount * 4);
    const weights = new Float32Array(joints.length);
    for (let i = 0; i < basePrim.vertexCount; i++) weights[i * 4] = 1;
    const skinnedMesh = renderer.uploadMesh(
      new Mesh('tan-skin', 'tan-skin', [
        new MeshPrimitive({
          id: 'tan-skin-p',
          vertices: basePrim.vertices,
          indices: basePrim.indices,
          skinning: { joints, weights },
        }),
      ]),
    );

    const material = new Material({ id: 'ext-mat' });
    const instanceData = new Float32Array(MESH_INSTANCE_FLOATS);
    packMeshInstance(instanceData, 0, new Matrix4());
    const emissiveData = new Float32Array(4);
    packMeshInstanceEmissive(emissiveData, 0, 1, 0.5, 0.25, 2);

    const vp = new Matrix4().perspective(1, 1, 0.1, 20, 'zero-to-one');
    const camera = {
      viewMatrix: new Matrix4(),
      projectionMatrix: vp,
      viewProjectionMatrix: vp,
      near: 0.1,
      far: 20,
      worldPosition: Vector3.ZERO,
      frustum: new Frustum().setFromViewProjection(vp),
    };
    const viewport = computeViewportMetrics(
      { logicalWidth: 320, logicalHeight: 240, devicePixelRatio: 1 },
      QUALITY_PRESETS.balanced,
    );

    renderer.renderFrame(
      camera,
      viewport,
      [
        { mesh: tanOnlyMesh, material, worldMatrix: new Matrix4() },
        {
          mesh: skinnedMesh,
          material,
          worldMatrix: new Matrix4(),
          jointMatrices: new Matrix4().elements,
        },
      ],
      undefined,
      undefined,
      [],
      null,
      [],
      [],
      [],
      [
        {
          id: 'ext-inst',
          mesh: tanOnlyMesh,
          material,
          instanceData,
          emissiveData,
          instanceCount: 1,
          version: 1,
        },
      ],
    );

    expect(defaultSizes).toEqual([16]);
    const mainPipe = seenPipelines.find((p) => p.entry === 'vs_main_ext');
    expect(mainPipe?.constants).toEqual({
      hasVertexColor: 0,
      hasVertexTangent: 1,
      hasVertexUv1: 0,
    });
    expect(mainPipe?.locs.sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 12]);
    expect(seenPipelines.some((p) => p.entry === 'vs_skinned_ext')).toBe(true);
    expect(seenPipelines.some((p) => p.entry === 'vs_instanced_emissive_ext')).toBe(true);

    renderer.dispose();
    backend.dispose();
    expect(spy.liveBuffers.size + spy.liveTextures.size).toBe(0);
  });
});
