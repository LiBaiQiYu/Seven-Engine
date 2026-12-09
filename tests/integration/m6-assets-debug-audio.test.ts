import { describe, expect, it } from 'vitest';
import {
  ASSETS_TOKEN,
  AssetsModule,
  VK_FORMAT_R8G8B8A8_SRGB,
  buildGlbFromMesh,
  buildKtx2Container,
  inspectGltfAsset,
  ktx2ToTextureImageData,
  optimizeMeshGeometry,
} from '@ure/assets';
import { AUDIO_TOKEN, AudioModule, MockAudioBackend } from '@ure/audio';
import { PerspectiveCamera } from '@ure/camera';
import { Engine, LogLevel, ManualClock, QUALITY_PRESETS, computeViewportMetrics } from '@ure/core';
import { DEBUG_TOKEN, DebugModule, auditSceneSnapshot } from '@ure/debug';
import { createBoxGeometry } from '@ure/geometry';
import { Vector3 } from '@ure/math';
import {
  Material,
  MockRenderBackend,
  RENDERER_TOKEN,
  RENDER_BACKEND_TOKEN,
  RendererModule,
} from '@ure/renderer-core';
import { Scene, SceneNode } from '@ure/scene';

describe('Integration: M6 Asset Pipeline (KTX2 + glTF Opt), Debug Overlay/Profiler/Audit & 3D Audio', () => {
  it('runs full KTX2 + glTF optimize + DebugRenderPass + FrameProfiler + Scene Audit + Spatial Audio pipeline', async () => {
    const backend = new MockRenderBackend();
    const audioBackend = new MockAudioBackend();
    const engine = new Engine({
      config: { logLevel: LogLevel.Silent },
      clock: new ManualClock(0),
    });

    engine
      .registerModule(new AssetsModule())
      .registerModule(new DebugModule())
      .registerModule(new AudioModule(audioBackend))
      .registerModule({
        name: 'mock-render-backend',
        provides: [RENDER_BACKEND_TOKEN],
        initialize(ctx) {
          backend.initialize(ctx.capabilities);
          ctx.registerService(RENDER_BACKEND_TOKEN, backend);
        },
        dispose() {
          backend.dispose();
        },
      })
      .registerModule(new RendererModule());

    await engine.initialize();
    engine.start();

    const assets = engine.resolve(ASSETS_TOKEN);
    const debug = engine.resolve(DEBUG_TOKEN);
    const audio = engine.resolve(AUDIO_TOKEN);
    const renderer = engine.resolve(RENDERER_TOKEN);

    // 1. Load KTX2 texture + GLB mesh with dependency tracking and mesh optimization
    const ktx2Buf = buildKtx2Container(4, 4, new Uint8Array(4 * 4 * 4).fill(220), {
      vkFormat: VK_FORMAT_R8G8B8A8_SRGB,
    });
    const ktx2 = assets.loadKtx2FromBuffer('crate-albedo.ktx2', ktx2Buf);
    const texImg = ktx2ToTextureImageData(ktx2, 0);
    const texHandle = renderer.uploadTexture({
      id: 'crate-albedo',
      width: texImg.width,
      height: texImg.height,
      format: 'rgba8',
      data: texImg.data,
    });

    const glbBuf = buildGlbFromMesh(createBoxGeometry({ id: 'crate-raw' }));
    const glbAsset = assets.loadGlbFromBuffer('crate.glb', glbBuf);
    assets.registerDependency('crate.glb', 'crate-albedo.ktx2');

    const gltfReport = inspectGltfAsset(glbAsset);
    expect(gltfReport.meshCount).toBe(1);
    const rawMesh = glbAsset.meshes[0];
    if (!rawMesh) throw new Error('Expected parsed mesh in GLB asset.');
    const opt = optimizeMeshGeometry(rawMesh);
    const meshHandle = renderer.uploadMesh(opt.mesh);

    // 2. Build scene, emit debug AABB & world axes, and render frame
    const scene = new Scene('m6-scene');
    const crateNode = new SceneNode('Crate', { id: 'crate-node' });
    crateNode.transform.setPosition(3, 0.5, 0);
    crateNode.localBounds = opt.mesh.bounds.clone();
    scene.root.addChild(crateNode);
    scene.updateWorldMatrices();

    debug.draw.clear();
    debug.draw.drawAxes({ x: 0, y: 0, z: 0 }, 1.5);
    debug.draw.drawAABB(crateNode.worldBounds);

    const vp = computeViewportMetrics(
      { logicalWidth: 800, logicalHeight: 600, devicePixelRatio: 1 },
      QUALITY_PRESETS.balanced,
    );
    const cam = new PerspectiveCamera({
      fovY: Math.PI / 3,
      position: { x: 0, y: 2, z: 6 },
    })
      .lookAt(Vector3.ZERO)
      .applyViewport(vp);

    const mat = new Material({
      id: 'crate-mat',
      shadingModel: 'pbr',
      baseColorTexture: texHandle,
    });
    const stats = renderer.renderFrame(
      cam.getViewSnapshot(),
      vp,
      [{ mesh: meshHandle, material: mat, worldMatrix: crateNode.worldMatrix }],
      undefined,
      0xffffffff,
      [],
      {
        vertices: debug.draw.getVertexSlice(),
        vertexCount: debug.draw.vertexCount,
        depthTest: true,
      },
    );

    expect(backend.recordedDebugLineVertices).toBe(debug.draw.vertexCount);
    expect(stats.geometryMemoryBytes).toBeGreaterThan(0);
    expect(stats.textureMemoryBytes).toBeGreaterThan(0);

    // 3. Record frame profile & run headless scene audit
    debug.profiler.record({
      frameTimeMs: 12.5,
      cpuUpdateMs: 1.2,
      renderSubmitMs: stats.renderSubmitTimeMs,
      drawCalls: stats.drawCalls,
      triangles: stats.triangles,
      geometryMemoryBytes: stats.geometryMemoryBytes,
      textureMemoryBytes: stats.textureMemoryBytes,
    });
    const summary = debug.profiler.getSummary();
    expect(summary.totalGpuMemoryBytes).toBe(stats.geometryMemoryBytes + stats.textureMemoryBytes);

    const audit = auditSceneSnapshot(
      [
        {
          id: crateNode.id,
          name: crateNode.name,
          worldMatrix: crateNode.worldMatrix,
          worldBounds: crateNode.worldBounds,
        },
      ],
      {
        drawCalls: stats.drawCalls,
        triangles: stats.triangles,
        totalGpuMemoryBytes: summary.totalGpuMemoryBytes,
      },
    );
    expect(audit.passed).toBe(true);

    // 4. Spatial audio tied to camera listener & crate world position
    audio.setListenerTransform({ x: 0, y: 2, z: 6 }, { x: 0, y: 0, z: -1 });
    const sfx = audio.createSource({
      id: 'crate-hum',
      clipId: 'hum',
      position: { x: 3, y: 0.5, z: 0 },
    });
    sfx.play();
    engine.tick(1 / 60);
    expect(sfx.effectivePan).toBeGreaterThan(0.2); // crate is to the right (+X)
    expect(sfx.effectiveGain).toBeGreaterThan(0);

    // 5. Cascade release + clean engine dispose
    assets.release('crate-albedo.ktx2');
    assets.release('crate.glb');
    expect(assets.unloadUnused()).toBe(2);

    engine.dispose();
    expect(backend.isDisposed).toBe(true);
    expect(audioBackend.disposed).toBe(true);
  });
});
