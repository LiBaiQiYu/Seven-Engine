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
import { Matrix3, Frustum, Matrix4, Vector3, degToRad } from '@ure/math';
import {
  BILLBOARD_INSTANCE_FLOATS,
  DEBUG_LINE_FLOATS,
  meshToGpuMeshDesc,
  createDefaultEnvironment,
  createPointLight,
  createSpotLight,
  ForwardRenderer,
  Material,
  RENDERER_TOKEN,
  type RenderCameraView,
  RendererModule,
} from '@ure/renderer-core';
import { setSkySeascape, setSkySingularity } from '@ure/renderer-core/experimental';
import { WebGPUBackend, WebGPUBackendModule, probeWebGPUSupport } from '@ure/renderer-webgpu';

import { createMockWebGpuDevice } from './mock-device';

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
  it('updates sea travel independently and clears both sky backdrops on returning to the dome', () => {
    const { device, context } = createMockWebGpuDevice();
    const uniforms: Float32Array[] = [];
    const lenses: Float32Array[] = [];
    device.queue.writeBuffer = (_buffer, _offset, data) => {
      if (data instanceof Float32Array && data.length === 860) {
        uniforms.push(data.slice(44, 50));
        lenses.push(data.slice(52, 60));
      }
    };
    const backend = new WebGPUBackend({ device, context });
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);
    const env = renderer.environment;
    env.sky.enabled = true;
    env.postProcess.enabled = env.shadows.enabled = false;
    const camera = createZeroToOneCamera();
    const viewport = computeViewportMetrics(
      { logicalWidth: 800, logicalHeight: 600, devicePixelRatio: 1 },
      QUALITY_PRESETS.balanced,
    );
    try {
      const sea = {
        aspect: 4 / 3,
        horizon: 0.42,
        sunX: 0.65,
        sunHeight: 0.22,
        seconds: 1,
        drift: 3,
      };
      setSkySeascape(env.sky, sea);
      renderer.renderFrame(camera, viewport, []);
      sea.seconds = 2;
      renderer.renderFrame(camera, viewport, []);
      setSkySeascape(env.sky, undefined);
      setSkySingularity(env.sky, {
        aspect: 4 / 3,
        centerX: 0.7,
        centerY: 0.3,
        radius: 0.16,
        angle: 0.2,
        seconds: 66,
        drift: 0.25,
        strength: 1,
      });
      renderer.renderFrame(camera, viewport, []);
      setSkySingularity(env.sky, undefined);
      renderer.renderFrame(camera, viewport, []);
      expect(lenses).toEqual([
        new Float32Array(8),
        new Float32Array(8),
        new Float32Array([4 / 3, 0.7, 0.3, 0.16, 0.2, 66, 0.25, 1]),
        new Float32Array(8),
      ]);
      expect(uniforms).toEqual([
        new Float32Array([4 / 3, 0.42, 0.65, 0.22, 1, 3]),
        new Float32Array([4 / 3, 0.42, 0.65, 0.22, 2, 3]),
        new Float32Array(6),
        new Float32Array(6),
      ]);
    } finally {
      renderer.dispose();
      backend.dispose();
    }
  });

  it('binds a cached line pipeline, isolates batches and rebuilds after device loss', () => {
    const { device, context, spy } = createMockWebGpuDevice();
    const backend = new WebGPUBackend({ device, context });
    backend.initialize(new CapabilityRegistry());
    const viewport = computeViewportMetrics(
      { logicalWidth: 800, logicalHeight: 600, devicePixelRatio: 1 },
      QUALITY_PRESETS.balanced,
    );
    const draw = () => {
      backend.beginFrame(viewport, { clearColor: true, clearDepth: true });
      for (const depthTest of [true, true, false]) {
        backend.drawDebugLines({
          batch: { vertices: new Float32Array(14), vertexCount: 2, depthTest },
          camera: createZeroToOneCamera(),
          environment: createDefaultEnvironment(),
          applyOutputEncoding: false,
        });
      }
      backend.endFrame();
    };
    draw();
    expect(spy.lines).toEqual([
      'line-list bgra8unorm less-equal',
      'pipeline',
      'group',
      'pipeline',
      'group',
      'line-list bgra8unorm always',
      'pipeline',
      'group',
    ]);
    const buffers = [...spy.liveBuffers];
    expect(buffers.length).toBeGreaterThanOrEqual(6);
    draw();
    expect([...spy.liveBuffers]).toEqual(buffers);
    expect(spy.lines.filter((s) => s.startsWith('line-list'))).toHaveLength(2);
    backend.simulateDeviceLost();
    expect(spy.liveBuffers.size).toBe(0);
    expect(spy.liveTextures.size).toBe(0);
    const next = createMockWebGpuDevice();
    backend.restoreWithDevice(next.device);
    draw();
    expect(next.spy.drawCalls).toBe(3);
    expect(next.spy.lines).toContain('line-list bgra8unorm always');
    backend.dispose();
    expect(next.spy.liveBuffers.size).toBe(0);
  });
  it('uploads aligned triangle indices, expands RGB and reuses PBR bindings across frames', () => {
    const { device, context, spy } = createMockWebGpuDevice();
    const backend = new WebGPUBackend({ device, context });
    backend.initialize(new CapabilityRegistry());
    const viewport = computeViewportMetrics(
      { logicalWidth: 800, logicalHeight: 600, devicePixelRatio: 1 },
      QUALITY_PRESETS.balanced,
    );
    const pixels: number[][] = [];
    device.queue.writeTexture = (_dest, data, layout) => {
      // The lazily created 1x1x1 fallback 3D voxel texture also goes through writeTexture.
      if (layout.bytesPerRow === 1 && layout.rowsPerImage === 1) return;
      expect(layout.bytesPerRow).toBe(4);
      if (data instanceof Uint8Array) pixels.push(Array.from(data));
    };
    const texture = backend.createTexture({
      id: 'rgb',
      width: 1,
      height: 1,
      format: 'rgb8',
      data: new Uint8Array([1, 2, 3]),
    });
    backend.updateTexture(texture, new Uint8Array([4, 5, 6]));
    expect(pixels).toEqual([
      [1, 2, 3, 255],
      [4, 5, 6, 255],
    ]);
    const sizes: number[] = [];
    device.queue.writeBuffer = (_buf, _offset, data) => {
      sizes.push(data.byteLength);
    };
    const first = meshToGpuMeshDesc(createBoxGeometry()).primitives[0];
    if (!first) throw new Error('Missing primitive');
    const mesh = backend.createMesh({
      id: 'triangle',
      primitives: [{ ...first, indices: new Uint16Array([0, 1, 2]), triangleCount: 1 }],
    });
    expect(sizes[1]).toBe(8);
    let groups = 0;
    device.createBindGroup = () => {
      groups++;
      return {};
    };
    const material = new Material({ id: 'test', baseColorTexture: texture });
    const camera = createZeroToOneCamera();
    const environment = createDefaultEnvironment();
    const draw = () => {
      backend.beginFrame(viewport, { clearColor: true, clearDepth: true });
      backend.setPipelineState(material.getPipelineState());
      backend.drawMeshPrimitive({
        mesh,
        primitiveIndex: 0,
        material,
        camera,
        environment,
        modelMatrix: new Matrix4(),
        normalMatrix: new Matrix3(),
        shadowMap: null,
        lightViewProjection: null,
        applyOutputEncoding: true,
      });
      backend.endFrame();
    };
    draw();
    expect(groups).toBeGreaterThan(0);
    const firstGroups = groups;
    draw();
    expect(groups).toBe(firstGroups);
    expect(spy.lines.filter((s) => s.startsWith('triangle-list'))).toHaveLength(1);
    backend.destroyTexture(texture);
    draw();
    expect(groups).toBeGreaterThan(firstGroups);
    material.cullMode = 'front';
    draw();
    expect(spy.lines.filter((s) => s.startsWith('triangle-list'))).toHaveLength(2);
    expect(spy.drawIndexedCalls).toBe(4);
    backend.dispose();
    expect(spy.liveBuffers.size + spy.liveTextures.size).toBe(0);
  });

  it('selects the strongest 32 lights, uploads once per frame and draws four atlas tiles', () => {
    const { device, context, spy } = createMockWebGpuDevice();
    const frames: Float32Array[] = [];
    const loads: string[] = [];
    const encoder = device.createCommandEncoder;
    device.createCommandEncoder = () => {
      const enc = encoder();
      const begin = enc.beginRenderPass;
      enc.beginRenderPass = (desc) => {
        if (!desc.colorAttachments.length)
          loads.push(desc.depthStencilAttachment?.depthLoadOp ?? '');
        return begin(desc);
      };
      return enc;
    };
    device.queue.writeBuffer = (_b, _offset, data) => {
      if (data instanceof Float32Array && data.length === 740) frames.push(data.slice());
    };
    const backend = new WebGPUBackend({ device, context });
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend),
      env = renderer.environment;
    env.postProcess.enabled = false;
    env.sky.enabled = false;
    env.shadows.technique = 'csm';
    env.shadows.cascadeCount = 4;
    Object.assign(env.sky, {
      cloudsEnabled: true,
      cloudShadowStrength: 0.75,
      cloudCoverage: 0.5,
      cloudTime: 12,
      cloudSpeed: 0.25,
    });
    for (let i = 0; i < 33; i++)
      env.pointLights.push(createPointLight(Vector3.ZERO, env.sun.color, i + 1, 5));
    env.spotLights.push(createSpotLight(Vector3.ZERO, Vector3.UP, env.sun.color, 100, 5));
    const mesh = renderer.uploadMesh(createBoxGeometry()),
      material = new Material({ id: 'test' });
    const item = { mesh, material, worldMatrix: new Matrix4() };
    const viewport = computeViewportMetrics(
      { logicalWidth: 800, logicalHeight: 600, devicePixelRatio: 1 },
      QUALITY_PRESETS.balanced,
    );
    renderer.renderFrame(createZeroToOneCamera(), viewport, [item, item]);
    expect(loads).toEqual(['clear', 'load', 'load', 'load']);
    expect(backend.submittedShadowCalls).toBe(8);
    expect(frames).toHaveLength(1);
    expect(frames[0]?.[0]).toBe(32);
    expect(frames[0]?.slice(1, 4)).toEqual(new Float32Array([0.75, 0.5, 3]));
    env.sky.cloudsEnabled = false;
    expect(frames[0]?.[135]).toBe(100);
    expect(frames[0]?.[259]).toBe(3);
    env.pointLights.length = 0;
    env.spotLights.length = 0;
    renderer.renderFrame(createZeroToOneCamera(), viewport, [item]);
    expect(frames[1]?.[0]).toBe(0);
    expect(frames[1]?.[1]).toBe(0);
    renderer.dispose();
    backend.dispose();
    expect(spy.liveBuffers.size + spy.liveTextures.size).toBe(0);
  });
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
    expect(spy.shaderModules).toEqual(['ure.wgsl.debug-lines', 'ure.wgsl.pbr', 'ure.wgsl.shadow']);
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
    const mat = new Material({
      id: 'wgpu-pbr',
      shadingModel: 'pbr',
      baseColorTexture: tex,
      normalTexture: renderer.createNormalMapTexture('relief', 16),
    });
    const drawsBefore = spy.drawCalls,
      submitsBefore = spy.submittedCmdBuffers;
    const fragments: string[] = [];
    const create = device.createRenderPipeline;
    device.createRenderPipeline = (d) => {
      if (d.fragment) fragments.push(d.fragment.entryPoint);
      if (d.fragment?.entryPoint === 'fs_sky') {
        expect(d.depthStencil?.depthWriteEnabled).toBe(false);
        expect(d.depthStencil?.depthCompare).toBe('less-equal');
      }
      return create(d);
    };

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
          softFadeDistance: 0.5,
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
    expect(fragments).toEqual(
      expect.arrayContaining([
        'fs_normal',
        'fs_lens',
        'fs_billboard',
        'fs_mip',
        'fs_sky',
        'fs_extract',
        'fs_horizontal',
        'fs_vertical',
        'fs_composite',
        'fs_fxaa',
      ]),
    );
    expect(spy.depthCopies).toBe(1);
    expect(stats.sceneColorPyramidMips).toBe(5);
    expect(spy.drawCalls - drawsBefore).toBe(14); // 8 scene/post draws, HDR blit and five mip levels
    expect(spy.submittedCmdBuffers - submitsBefore).toBe(1); // unified single-encoder submission: shadow + main + postprocess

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
