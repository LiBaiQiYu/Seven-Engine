import { describe, expect, it } from 'vitest';
import {
  CapabilityRegistry,
  Engine,
  LogLevel,
  ManualClock,
  QUALITY_PRESETS,
  computeViewportMetrics,
} from '@ure/core';
import { createBoxGeometry } from '@ure/geometry';
import { Frustum, Matrix4, Vector3, degToRad } from '@ure/math';
import {
  BILLBOARD_INSTANCE_FLOATS,
  DEBUG_LINE_FLOATS,
  ForwardRenderer,
  Material,
  RENDERER_TOKEN,
  type RenderCameraView,
  RendererModule,
} from '@ure/renderer-core';
import {
  type GpuBufferLike,
  type GpuCanvasContextLike,
  type GpuDeviceLike,
  type GpuTextureLike,
  WebGPUBackend,
  WebGPUBackendModule,
  probeWebGPUSupport,
} from '@ure/renderer-webgpu';

interface WebGpuSpy {
  liveBuffers: Set<GpuBufferLike>;
  liveTextures: Set<GpuTextureLike>;
  shaderModules: string[];
  submittedCmdBuffers: number;
  drawCalls: number;
  drawIndexedCalls: number;
  configuredCount: number;
  writeTextureCalls: number;
}

function createMockWebGpuDevice(): {
  device: GpuDeviceLike;
  context: GpuCanvasContextLike;
  spy: WebGpuSpy;
} {
  const spy: WebGpuSpy = {
    liveBuffers: new Set(),
    liveTextures: new Set(),
    shaderModules: [],
    submittedCmdBuffers: 0,
    drawCalls: 0,
    drawIndexedCalls: 0,
    configuredCount: 0,
    writeTextureCalls: 0,
  };

  const makeTexture = (width: number, height: number, tracked: boolean): GpuTextureLike => {
    const tex: GpuTextureLike = {
      width,
      height,
      createView: () => ({}),
      destroy: () => {
        if (tracked) spy.liveTextures.delete(tex);
      },
    };
    if (tracked) spy.liveTextures.add(tex);
    return tex;
  };

  const swapChainTex = makeTexture(800, 600, false);

  const device: GpuDeviceLike = {
    limits: { maxTextureDimension2D: 8192, maxColorAttachments: 8, maxVertexBuffers: 8 },
    queue: {
      writeBuffer: () => {},
      writeTexture: () => {
        spy.writeTextureCalls++;
      },
      submit: (cmds) => {
        spy.submittedCmdBuffers += cmds.length;
      },
    },
    createBuffer: (desc) => {
      const buf: GpuBufferLike = {
        size: desc.size,
        destroy: () => {
          spy.liveBuffers.delete(buf);
        },
      };
      spy.liveBuffers.add(buf);
      return buf;
    },
    createTexture: (desc) => makeTexture(desc.size.width, desc.size.height, true),
    createShaderModule: (desc) => {
      spy.shaderModules.push(desc.label ?? 'unnamed');
      return { label: desc.label };
    },
    createCommandEncoder: () => ({
      beginRenderPass: () => ({
        setViewport: () => {},
        setVertexBuffer: () => {},
        setIndexBuffer: () => {},
        draw: () => {
          spy.drawCalls++;
        },
        drawIndexed: () => {
          spy.drawIndexedCalls++;
        },
        end: () => {},
      }),
      finish: () => ({}),
    }),
    destroy: () => {},
  };

  const context: GpuCanvasContextLike = {
    configure: () => {
      spy.configuredCount++;
    },
    getCurrentTexture: () => swapChainTex,
  };

  return { device, context, spy };
}

function createZeroToOneCamera(): RenderCameraView {
  const pos = new Vector3(0, 2, 6);
  const view = new Matrix4().lookAt(pos, Vector3.ZERO, Vector3.UP);
  const proj = new Matrix4().perspective(degToRad(60), 16 / 9, 0.1, 100, 'zero-to-one');
  const vp = new Matrix4().multiplyMatrices(proj, view);
  return {
    viewMatrix: view,
    projectionMatrix: proj,
    viewProjectionMatrix: vp,
    frustum: new Frustum().setFromViewProjection(vp),
    worldPosition: pos,
    near: 0.1,
    far: 100,
  };
}

describe('Contract: @ure/renderer-webgpu drop-in IRenderBackend & zero GPU leaks', () => {
  it('executes full ForwardRenderer pipeline with zero-to-one clip depth, recovers device lost, and frees 100% of resources', () => {
    const { device, context, spy } = createMockWebGpuDevice();
    const caps = new CapabilityRegistry();
    const backend = new WebGPUBackend({ device, context });
    backend.initialize(caps);

    expect(backend.backendId).toBe('webgpu');
    expect(backend.clipDepth).toBe('zero-to-one');
    expect(caps.hasBackend('webgpu')).toBe(true);
    expect(caps.getValue('webgpu', 'shadingLanguage')).toBe('wgsl');
    expect(caps.getLimit('webgpu', 'maxTextureSize')).toBe(8192);
    expect(spy.shaderModules).toEqual(['ure.wgsl.pbr', 'ure.wgsl.shadow', 'ure.wgsl.debug-lines']);
    expect(spy.configuredCount).toBe(1);

    const renderer = new ForwardRenderer(backend);
    const box = renderer.uploadMesh(createBoxGeometry());
    const tex = renderer.createCheckerTexture('wgpu-checker', 16, 4);
    const writesBefore = spy.writeTextureCalls;
    const liveTexBefore = spy.liveTextures.size;
    expect(renderer.updateTexture('wgpu-checker', new Uint8Array(16 * 16 * 4).fill(200))).toBe(
      true,
    );
    expect(spy.writeTextureCalls).toBe(writesBefore + 1);
    expect(spy.liveTextures.size).toBe(liveTexBefore);
    const mat = new Material({ id: 'wgpu-pbr', shadingModel: 'pbr', baseColorTexture: tex });

    const vp = computeViewportMetrics(
      { logicalWidth: 800, logicalHeight: 600, devicePixelRatio: 1 },
      QUALITY_PRESETS.balanced,
    );
    renderer.environment.sky.enabled = true;

    const stats = renderer.renderFrame(
      createZeroToOneCamera(),
      vp,
      [
        { mesh: box, material: mat, worldMatrix: new Matrix4() },
        {
          mesh: box,
          material: new Material({
            id: 'wgpu-cloak',
            shadingModel: 'pbr',
            transmission: 0.9,
            ior: 1.3,
          }),
          worldMatrix: new Matrix4().makeTranslation(1, 0, 0),
        },
      ],
      undefined,
      0xffffffff,
      [
        {
          id: 'sparks',
          instanceData: new Float32Array(16 * BILLBOARD_INSTANCE_FLOATS),
          instanceCount: 16,
        },
      ],
      { vertices: new Float32Array(4 * DEBUG_LINE_FLOATS), vertexCount: 4, depthTest: true },
    );

    expect(stats.shadowDrawCalls).toBe(1);
    expect(stats.opaqueCalls).toBe(1);
    expect(stats.refractionCalls).toBe(1);
    expect(stats.skyRendered).toBe(true);
    expect(stats.instancedBillboardCalls).toBe(1);
    expect(stats.postProcessActive).toBe(true);
    expect(backend.submittedShadowCalls).toBe(1);
    expect(backend.submittedDrawCalls).toBe(3); // 1 opaque + 1 depth pre-pass + 1 refraction
    expect(backend.submittedFramebufferCopies).toBe(1);
    expect(backend.submittedInstancedCalls).toBe(1);
    expect(backend.submittedDebugLineVertices).toBe(4);
    expect(spy.drawIndexedCalls).toBe(4); // 1 shadow + 1 opaque + 1 depth pre-pass + 1 refraction
    expect(spy.drawCalls).toBe(4); // 1 sky + 1 instanced + 1 debug lines + 1 postprocess
    expect(spy.submittedCmdBuffers).toBe(3); // shadow + main + postprocess

    // Simulate WebGPU device lost & restore with a fresh device
    backend.simulateDeviceLost();
    expect(backend.isContextLost).toBe(true);
    const recovered = createMockWebGpuDevice();
    backend.restoreWithDevice(recovered.device);
    expect(backend.isContextLost).toBe(false);

    renderer.renderFrame(createZeroToOneCamera(), vp, [
      { mesh: box, material: mat, worldMatrix: new Matrix4() },
    ]);
    expect(recovered.spy.drawIndexedCalls).toBe(2);

    // Dispose and verify 0 leaked GPU buffers/textures on recovered device
    renderer.dispose();
    backend.dispose();
    expect(recovered.spy.liveBuffers.size).toBe(0);
    expect(recovered.spy.liveTextures.size).toBe(0);
  });

  it('plugs into Engine via WebGPUBackendModule with zero changes to RendererModule', async () => {
    const { device, context } = createMockWebGpuDevice();
    const engine = new Engine({
      config: { logLevel: LogLevel.Silent },
      clock: new ManualClock(0),
    });

    engine
      .registerModule(new RendererModule())
      .registerModule(new WebGPUBackendModule({ device, context }));

    await engine.initialize();
    expect(engine.getModuleInitializationOrder()).toEqual(['renderer-webgpu', 'renderer']);
    expect(engine.resolve(RENDERER_TOKEN).backend.backendId).toBe('webgpu');
    expect(engine.resolve(RENDERER_TOKEN).backend.clipDepth).toBe('zero-to-one');

    const probe = await probeWebGPUSupport();
    expect(typeof probe.available).toBe('boolean');
    expect(typeof probe.preferredFormat).toBe('string');

    engine.dispose();
  });
});
