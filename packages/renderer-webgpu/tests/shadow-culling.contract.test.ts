import { it, expect, vi } from 'vitest';
import { CapabilityRegistry } from '@ure/core';
import { createBoxGeometry } from '@ure/geometry';
import { Matrix4 } from '@ure/math';
import { Material, meshToGpuMeshDesc } from '@ure/renderer-core';
import { WebGPUBackend } from '@ure/renderer-webgpu';
import { createMockWebGpuDevice } from './mock-device';

it('separates double-sided cloth and solid shadow pipelines with identical vertex layouts', () => {
  const { device, context } = createMockWebGpuDevice();
  const backend = new WebGPUBackend({ device, context });
  backend.initialize(new CapabilityRegistry());
  const mesh = backend.createMesh(meshToGpuMeshDesc(createBoxGeometry()));
  const command = {
    mesh,
    modelMatrix: new Matrix4(),
    lightViewProjection: new Matrix4(),
    primitiveIndex: 0,
  };
  const pipeline = vi.spyOn(device, 'createRenderPipeline');
  backend.beginShadowPass(backend.createShadowMap('sun', 256));
  backend.drawShadowCaster(command);
  backend.drawShadowCaster({
    ...command,
    material: new Material({ id: 'cloth', doubleSided: true }),
  });
  backend.drawShadowCaster(command);
  backend.endShadowPass();
  expect(pipeline.mock.calls.map(([desc]) => desc.primitive.cullMode)).toEqual(['back', 'none']);
  expect(backend.submittedShadowCalls).toBe(3);
  backend.dispose();
});
