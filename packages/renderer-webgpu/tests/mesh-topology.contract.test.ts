import { expect, it } from 'vitest';
import { CapabilityRegistry, computeViewportMetrics, QUALITY_PRESETS } from '@ure/core';
import { Matrix3, Matrix4, Vector3, Frustum } from '@ure/math';
import { Material, createDefaultEnvironment, type GpuPrimitiveDesc } from '@ure/renderer-core';
import { WebGPUBackend } from '@ure/renderer-webgpu';
import { createMockWebGpuDevice } from './mock-device';

it('separates mesh topologies and strip widths in main and shadow caches', () => {
  const { device, context, spy } = createMockWebGpuDevice();
  const backend = new WebGPUBackend({ device, context });
  backend.initialize(new CapabilityRegistry());
  const pipelines: string[] = [];
  const create = device.createRenderPipeline;
  device.createRenderPipeline = (desc) => {
    const p = desc.primitive;
    pipelines.push(p.topology + ':' + (p.stripIndexFormat ?? '-'));
    const defaults = desc.vertex.buffers.at(-1);
    expect(defaults?.arrayStride).toBe(0);
    expect(defaults?.attributes.map((a) => a.shaderLocation)).toEqual([1, 2]);
    if (p.topology !== 'triangle-list') expect(desc.depthStencil?.depthBias ?? 0).toBe(0);
    return create(desc);
  };
  const primitive: GpuPrimitiveDesc = {
    topology: 'lines',
    vertexCount: 3,
    triangleCount: 0,
    strideBytes: 12,
    vertexData: new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0]),
    attributes: [
      {
        location: 0,
        type: 'float32',
        components: 3,
        normalized: false,
        offsetBytes: 0,
        strideBytes: 12,
      },
    ],
  };
  const mesh = backend.createMesh({
    id: 'mixed',
    primitives: [
      primitive,
      { ...primitive, topology: 'points' },
      { ...primitive, topology: 'line-strip' },
      { ...primitive, topology: 'line-strip', indices: new Uint16Array([0, 1, 2]) },
      { ...primitive, topology: 'line-strip', indices: new Uint32Array([0, 1, 2]) },
      { ...primitive, topology: 'triangles', triangleCount: 1 },
    ],
  });
  const shadow = backend.createShadowMap('map', 64);
  const material = new Material({ id: 'flat', shadingModel: 'unlit' });
  const environment = createDefaultEnvironment();
  const vp = new Matrix4();
  const camera = {
    viewMatrix: vp,
    projectionMatrix: vp,
    viewProjectionMatrix: vp,
    worldPosition: Vector3.ZERO,
    near: 0.1,
    far: 30,
    frustum: new Frustum(),
  };
  const viewport = computeViewportMetrics(
    { logicalWidth: 128, logicalHeight: 128, devicePixelRatio: 1 },
    QUALITY_PRESETS.balanced,
  );
  for (let i = 0; i < 2; i++) {
    backend.beginShadowPass(shadow);
    for (let primitiveIndex = 0; primitiveIndex < mesh.primitiveCount; primitiveIndex++)
      backend.drawShadowCaster({ mesh, primitiveIndex, modelMatrix: vp, lightViewProjection: vp });
    backend.endShadowPass();
    backend.beginFrame(viewport, { clearColor: true, clearDepth: true });
    backend.setPipelineState(material.getPipelineState());
    for (let primitiveIndex = 0; primitiveIndex < mesh.primitiveCount; primitiveIndex++)
      backend.drawMeshPrimitive({
        mesh,
        primitiveIndex,
        material,
        camera,
        environment,
        modelMatrix: vp,
        normalMatrix: new Matrix3(),
        shadowMap: null,
        lightViewProjection: null,
        applyOutputEncoding: true,
      });
    backend.endFrame();
  }
  const variants = [
    'line-list:-',
    'point-list:-',
    'line-strip:-',
    'line-strip:uint16',
    'line-strip:uint32',
    'triangle-list:-',
  ];
  expect(pipelines).toEqual([...variants, ...variants]);
  expect(spy.drawIndexedCalls).toBe(8);
  expect(spy.drawCalls).toBe(16);
  backend.dispose();
  expect(spy.liveBuffers.size + spy.liveTextures.size).toBe(0);
});
