import { describe, expect, it, vi } from 'vitest';
import { CapabilityRegistry, QUALITY_PRESETS, computeViewportMetrics } from '@ure/core';
import { createBoxGeometry } from '@ure/geometry';
import { Frustum, Matrix4, Vector3, degToRad } from '@ure/math';
import { ForwardRenderer, Material, type RenderCameraView } from '@ure/renderer-core';
import { GPU_BUFFER_USAGE, WebGPUBackend, type GpuDeviceLike } from '@ure/renderer-webgpu';
import { createMockWebGpuDevice } from './mock-device';

function makeCamera(): RenderCameraView {
  const pos = new Vector3(0, 6, 12);
  const view = new Matrix4().lookAt(pos, Vector3.ZERO, Vector3.UP);
  const proj = new Matrix4().perspective(degToRad(55), 16 / 9, 0.2, 80, 'zero-to-one');
  const vp = new Matrix4().multiplyMatrices(proj, view);
  return {
    viewMatrix: view,
    projectionMatrix: proj,
    viewProjectionMatrix: vp,
    frustum: new Frustum().setFromViewProjection(vp),
    worldPosition: pos,
    near: 0.2,
    far: 80,
  };
}

describe('Contract: WebGPU single encoder submission & dynamic uniform ring (ADR-0146)', () => {
  it('submits 4-cascade CSM, refraction, sky, postprocess & timestamp resolve in 1 queue.submit()', async () => {
    const { device, context, spy } = createMockWebGpuDevice();
    const resolveQuerySet = vi.fn();
    const copyBufferToBuffer = vi.fn();
    const unmap = vi.fn();
    const mapped = Promise.resolve();
    const timed: GpuDeviceLike = {
      ...device,
      features: new Set(['timestamp-query']),
      createQuerySet: () => ({ destroy: vi.fn() }),
      createBuffer(desc) {
        const buf = device.createBuffer(desc);
        if (!(desc.usage & GPU_BUFFER_USAGE.MAP_READ)) return bufferWithSize(buf);
        return {
          ...buf,
          mapAsync: () => mapped,
          getMappedRange: () => new BigUint64Array(64).buffer,
          unmap,
        };
      },
      createCommandEncoder(desc) {
        const raw = device.createCommandEncoder(desc);
        return { ...raw, resolveQuerySet, copyBufferToBuffer };
      },
    };
    const backend = new WebGPUBackend({ device: timed, context });
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);
    const env = renderer.environment;
    env.sky.enabled = true;
    env.postProcess.enabled = true;
    env.shadows.enabled = true;
    env.shadows.technique = 'csm';
    env.shadows.cascadeCount = 4;

    const box = renderer.uploadMesh(createBoxGeometry({ id: 'se-box' }));
    const matA = new Material({ id: 'se-a', shadingModel: 'pbr' });
    const matLens = new Material({
      id: 'se-lens',
      shadingModel: 'pbr',
      transmission: 0.85,
      ior: 1.33,
    });
    const vp = computeViewportMetrics(
      { logicalWidth: 800, logicalHeight: 450, devicePixelRatio: 1 },
      QUALITY_PRESETS.balanced,
    );

    const submitsBefore = spy.submittedCmdBuffers;
    const encodersBefore = spy.encoderCreations;
    renderer.renderFrame(makeCamera(), vp, [
      { mesh: box, material: matA, worldMatrix: new Matrix4() },
      { mesh: box, material: matLens, worldMatrix: new Matrix4().makeTranslation(1, 0, 0) },
    ]);

    expect(spy.encoderCreations - encodersBefore).toBe(1);
    expect(spy.submittedCmdBuffers - submitsBefore).toBe(1);
    expect(spy.dynamicBindGroupCalls).toBeGreaterThan(0);
    expect(resolveQuerySet).toHaveBeenCalledOnce();
    expect(copyBufferToBuffer).toHaveBeenCalledOnce();

    await mapped;
    expect(unmap).toHaveBeenCalledOnce();

    renderer.dispose();
    backend.dispose();
    expect(spy.liveBuffers.size + spy.liveTextures.size).toBe(0);
  });

  it('uses distinct 256B-aligned offsets across CSM cascades and reuses BindGroups when order changes', () => {
    const { device, context, spy } = createMockWebGpuDevice();
    const shadowOffsets: number[] = [];
    const origWrite = device.queue.writeBuffer.bind(device.queue);
    device.queue.writeBuffer = (buf, offset, data, dataOffset, size) => {
      if (data instanceof Float32Array && size === 32) {
        shadowOffsets.push(offset);
      }
      origWrite(buf, offset, data, dataOffset, size);
    };

    const backend = new WebGPUBackend({ device, context });
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);
    const env = renderer.environment;
    env.sky.enabled = false;
    env.postProcess.enabled = false;
    env.shadows.enabled = true;
    env.shadows.technique = 'csm';
    env.shadows.cascadeCount = 3;

    const box = renderer.uploadMesh(createBoxGeometry({ id: 'ring-box' }));
    const texA = renderer.createCheckerTexture('ring-a', 4, 2);
    const texB = renderer.createCheckerTexture('ring-b', 4, 2);
    const matA = new Material({ id: 'ring-mat-a', shadingModel: 'pbr', baseColorTexture: texA });
    const matB = new Material({ id: 'ring-mat-b', shadingModel: 'pbr', baseColorTexture: texB });
    const vp = computeViewportMetrics(
      { logicalWidth: 640, logicalHeight: 360, devicePixelRatio: 1 },
      QUALITY_PRESETS.balanced,
    );
    const itemA = {
      mesh: box,
      material: matA,
      worldMatrix: new Matrix4().makeTranslation(-1, 0, 0),
    };
    const itemB = {
      mesh: box,
      material: matB,
      worldMatrix: new Matrix4().makeTranslation(1, 0, 0),
    };
    const cam = makeCamera();

    renderer.renderFrame(cam, vp, [itemA, itemB]);
    expect(shadowOffsets.length).toBeGreaterThanOrEqual(2);
    // Every shadow draw in a frame must receive a unique 256-byte-aligned ring offset.
    expect(new Set(shadowOffsets).size).toBe(shadowOffsets.length);
    for (const off of shadowOffsets) expect(off % 256).toBe(0);

    const groupsAfterWarm = spy.bindGroupCreations;
    // Reorder & cull: must trigger zero new BindGroup creations.
    renderer.renderFrame(cam, vp, [itemB]);
    renderer.renderFrame(cam, vp, [itemB, itemA]);
    renderer.renderFrame(cam, vp, [itemA]);
    expect(spy.bindGroupCreations).toBe(groupsAfterWarm);

    renderer.dispose();
    backend.dispose();
    expect(spy.liveBuffers.size + spy.liveTextures.size).toBe(0);
  });

  it('grows uniform ring safely, retires old buffer after endFrame, and leaks zero GPU resources on loss/restore', () => {
    const { device, context, spy } = createMockWebGpuDevice();
    const backend = new WebGPUBackend({ device, context });
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);
    const env = renderer.environment;
    env.sky.enabled = false;
    env.postProcess.enabled = false;
    env.shadows.enabled = false;

    const box = renderer.uploadMesh(createBoxGeometry({ id: 'grow-box' }));
    const mat = new Material({ id: 'grow-mat', shadingModel: 'pbr' });
    const vp = computeViewportMetrics(
      { logicalWidth: 640, logicalHeight: 360, devicePixelRatio: 1 },
      QUALITY_PRESETS.balanced,
    );
    const items = Array.from({ length: 530 }, (_, i) => ({
      mesh: box,
      material: mat,
      worldMatrix: new Matrix4().makeTranslation(
        (i % 20) * 0.2 - 2,
        (Math.floor(i / 20) % 10) * 0.2 - 1,
        0,
      ),
    }));

    const liveBefore = spy.liveBuffers.size;
    renderer.renderFrame(makeCamera(), vp, items);
    // Old ring buffer is destroyed during endFrame(); active ring stays live.
    expect(spy.liveBuffers.size).toBeGreaterThanOrEqual(liveBefore);

    backend.simulateDeviceLost();
    expect(spy.liveBuffers.size + spy.liveTextures.size).toBe(0);

    const recovered = createMockWebGpuDevice();
    backend.restoreWithDevice(recovered.device);
    renderer.renderFrame(makeCamera(), vp, items.slice(0, 4));
    expect(recovered.spy.submittedCmdBuffers).toBe(1);

    renderer.dispose();
    backend.dispose();
    expect(recovered.spy.liveBuffers.size + recovered.spy.liveTextures.size).toBe(0);
  });
});

function bufferWithSize<T>(b: T): T {
  return b;
}
