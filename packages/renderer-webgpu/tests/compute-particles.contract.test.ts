import { describe, expect, it } from 'vitest';
import { CapabilityRegistry, computeViewportMetrics, QUALITY_PRESETS } from '@ure/core';
import { createBoxGeometry } from '@ure/geometry';
import { Frustum, Matrix4, Vector3 } from '@ure/math';
import {
  ForwardRenderer,
  Material,
  MESH_INSTANCE_FLOATS,
  packMeshInstance,
  packMeshInstanceEmissive,
} from '@ure/renderer-core';
import {
  COMPUTE_PARTICLE_BYTES,
  COMPUTE_PARTICLE_FLOATS,
  GpuComputeParticleSystem,
  WebGPUBackend,
  supportsWebGpuComputeParticles,
  type GpuDeviceLike,
} from '@ure/renderer-webgpu';
import { createMockWebGpuDevice } from './mock-device';

function attachComputeSupport(base: GpuDeviceLike) {
  const dispatches: number[] = [];
  const writes: { size: number }[] = [];
  const renderDraws: { vertexCount: number; instanceCount: number; slot0Size: number }[] = [];
  const origWrite = base.queue.writeBuffer.bind(base.queue);
  base.queue.writeBuffer = (buf, offset, data, start, size) => {
    const byteSize =
      data instanceof ArrayBuffer
        ? data.byteLength
        : size !== undefined
          ? size * (data instanceof Float32Array ? 4 : 1)
          : data.byteLength;
    writes.push({ size: byteSize });
    origWrite(buf, offset, data, start, size);
  };
  base.createComputePipeline = () => ({ getBindGroupLayout: () => ({}) });
  base.createCommandEncoder = () => {
    let boundVertex0Size = 0;
    return {
      copyTextureToTexture: () => {},
      beginComputePass: () => ({
        setPipeline: () => {},
        setBindGroup: () => {},
        dispatchWorkgroups: (x) => {
          dispatches.push(x);
        },
        end: () => {},
      }),
      beginRenderPass: () => ({
        setPipeline: () => {},
        setBindGroup: () => {},
        setViewport: () => {},
        setVertexBuffer: (slot, buffer) => {
          if (slot === 0) boundVertex0Size = buffer.size;
        },
        setIndexBuffer: () => {},
        draw: (vertexCount, instanceCount = 1) => {
          renderDraws.push({ vertexCount, instanceCount, slot0Size: boundVertex0Size });
        },
        drawIndexed: () => {},
        end: () => {},
      }),
      finish: () => ({}),
    };
  };
  return { dispatches, writes, renderDraws };
}

describe('ADR-0104 / URE-0039 WebGPU compute particles & instanced emissive', () => {
  it('strictly reports false when compute pipelines are absent (never fakes compute)', () => {
    const { device } = createMockWebGpuDevice();
    expect(supportsWebGpuComputeParticles(null)).toBe(false);
    expect(supportsWebGpuComputeParticles(device)).toBe(false);
    expect(() => new GpuComputeParticleSystem(device)).toThrow(/compute pipeline support/i);
  });

  it('simulates >= 20,000 GPU-resident particles with zero per-frame CPU particle copies and recovers on device loss', () => {
    const mock = createMockWebGpuDevice();
    const trace = attachComputeSupport(mock.device);
    const sys = new GpuComputeParticleSystem(mock.device, { count: 24576, seed: 42 });
    expect(sys.count).toBe(24576);
    expect(sys.workgroupCount).toBe(384);
    expect(COMPUTE_PARTICLE_FLOATS).toBe(12);
    expect(COMPUTE_PARTICLE_BYTES).toBe(48);

    // Clear initial seed uploads before checking steady-state frames.
    trace.writes.length = 0;
    const enc = mock.device.createCommandEncoder();
    const stepped = sys.step(enc, {
      dt: 1 / 60,
      time: 1.5,
      attractors: [
        { x: -2, y: 0, z: 0, mass: 8 },
        { x: 2, y: 0.5, z: -1, mass: 6 },
      ],
    });
    expect(stepped).toBe(true);
    expect(trace.dispatches).toEqual([384]);
    // Only the 128-byte uniform block is uploaded during step().
    expect(trace.writes).toEqual([{ size: 128 }]);

    const pass = enc.beginRenderPass({ colorAttachments: [] });
    const rendered = sys.render(
      pass,
      new Matrix4(),
      { x: 1, y: 0, z: 0 },
      { x: 0, y: 1, z: 0 },
      'rgba16float',
      true,
      4,
    );
    expect(rendered).toBe(true);
    expect(trace.renderDraws).toEqual([
      { vertexCount: 6, instanceCount: 24576, slot0Size: 24576 * 48 },
    ]);

    // Verify MRT-safe particle pass outputs 2 targets with writeMask: 0 on surface attachment.
    let mrtEntry = '';
    let mrtTargets: readonly { format: string; writeMask?: number }[] = [];
    const origPipe = mock.device.createRenderPipeline.bind(mock.device);
    mock.device.createRenderPipeline = (desc) => {
      mrtEntry = desc.fragment?.entryPoint ?? '';
      mrtTargets = desc.fragment?.targets ?? [];
      return origPipe(desc);
    };
    const renderedMrt = sys.render(
      pass,
      new Matrix4(),
      { x: 1, y: 0, z: 0 },
      { x: 0, y: 1, z: 0 },
      'rgba16float',
      true,
      1,
      true,
    );
    expect(renderedMrt).toBe(true);
    expect(mrtEntry).toBe('fs_particle_mrt');
    expect(mrtTargets).toHaveLength(2);
    expect(mrtTargets[1]?.writeMask).toBe(0);

    sys.handleDeviceLost();
    expect(sys.isDeviceLost).toBe(true);
    expect(sys.step(enc, { dt: 1 / 60, time: 1.6 })).toBe(false);

    const recovered = createMockWebGpuDevice();
    const recoveredTrace = attachComputeSupport(recovered.device);
    sys.restore(recovered.device);
    expect(sys.isDeviceLost).toBe(false);
    expect(
      sys.step(recovered.device.createCommandEncoder(), {
        dt: 1 / 60,
        time: 0.1,
      }),
    ).toBe(true);
    expect(recoveredTrace.dispatches).toEqual([384]);

    sys.dispose();
    expect(recovered.spy.liveBuffers.size).toBe(0);
    mock.device.destroy();
  });

  it('uses instancedEmissive layout (slot 2 / location 13) only when emissiveData is provided', () => {
    const { device, context, spy } = createMockWebGpuDevice();
    const vertexLayouts: number[][] = [];
    const boundSlots: number[] = [];
    const origCreatePipe = device.createRenderPipeline.bind(device);
    device.createRenderPipeline = (desc) => {
      const locs = desc.vertex.buffers.flatMap((b) => b.attributes.map((a) => a.shaderLocation));
      vertexLayouts.push(locs);
      return origCreatePipe(desc);
    };
    const origCreateEnc = device.createCommandEncoder.bind(device);
    device.createCommandEncoder = (desc) => {
      const enc = origCreateEnc(desc);
      const origBegin = enc.beginRenderPass.bind(enc);
      enc.beginRenderPass = (passDesc) => {
        const pass = origBegin(passDesc);
        const origSetVb = pass.setVertexBuffer.bind(pass);
        pass.setVertexBuffer = (slot, buf, off) => {
          boundSlots.push(slot);
          origSetVb(slot, buf, off);
        };
        return pass;
      };
      return enc;
    };

    const backend = new WebGPUBackend({ device, context });
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);
    renderer.environment.sky.enabled = false;
    renderer.environment.postProcess.enabled = false;
    renderer.environment.shadows.enabled = false;
    const mesh = renderer.uploadMesh(createBoxGeometry());
    const material = new Material({ id: 'debris' });
    const instanceData = new Float32Array(MESH_INSTANCE_FLOATS * 2);
    packMeshInstance(instanceData, 0, new Matrix4().makeTranslation(-1, 0, -4));
    packMeshInstance(instanceData, 1, new Matrix4().makeTranslation(1, 0, -4));
    const emissiveData = new Float32Array(8);
    packMeshInstanceEmissive(emissiveData, 0, 1.0, 0.3, 0.05, 4.0);
    packMeshInstanceEmissive(emissiveData, 1, 0.2, 0.1, 0.05, 0.5);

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
      [],
      undefined,
      undefined,
      [],
      null,
      [],
      [],
      [],
      [
        {
          id: 'hot-debris',
          mesh,
          material,
          instanceData,
          emissiveData,
          instanceCount: 2,
          version: 1,
        },
      ],
    );

    expect(vertexLayouts.some((locs) => locs.includes(13))).toBe(true);
    expect(boundSlots).toContain(2);

    renderer.dispose();
    backend.dispose();
    expect(spy.liveBuffers.size + spy.liveTextures.size).toBe(0);
  });
});
