import { describe, expect, it } from 'vitest';
import { PerspectiveCamera } from '@ure/camera';
import { Engine, LogLevel, ManualClock, QUALITY_PRESETS, computeViewportMetrics } from '@ure/core';
import { DEBUG_TOKEN, DebugModule } from '@ure/debug';
import { createBoxGeometry } from '@ure/geometry';
import { DEG_TO_RAD } from '@ure/math';
import {
  type DecalDesc,
  Material,
  MockRenderBackend,
  RENDER_BACKEND_TOKEN,
  RENDERER_TOKEN,
  RendererModule,
  createLocalFogVolume,
} from '@ure/renderer-core';
import { SCENE_TOKEN, SceneModule } from '@ure/scene';

describe('Integration: Phase 2 Atmosphere, CSM, Contact Shadows & Decals Pipeline (ADR-0020)', () => {
  it('runs deterministic headless frames with 3-cascade CSM, Volumetric God Rays, Local Fog Volumes, and lifecycle Decals', async () => {
    const clock = new ManualClock();
    const backend = new MockRenderBackend();
    const engine = new Engine({
      config: {
        logLevel: LogLevel.Error,
        qualityTier: 'quality',
        initialViewport: { logicalWidth: 1280, logicalHeight: 720, devicePixelRatio: 1 },
      },
      clock,
    });

    engine
      .registerModule({
        name: 'mock-backend',
        provides: [RENDER_BACKEND_TOKEN],
        initialize: (ctx) => {
          backend.initialize(ctx.capabilities);
          ctx.registerService(RENDER_BACKEND_TOKEN, backend);
        },
        dispose: () => backend.dispose(),
      })
      .registerModule(new SceneModule())
      .registerModule(new RendererModule())
      .registerModule(new DebugModule());
    await engine.initialize();

    const scene = engine.resolve(SCENE_TOKEN);
    const renderer = engine.resolve(RENDERER_TOKEN);
    const debug = engine.resolve(DEBUG_TOKEN);

    renderer.applyQualityProfile(QUALITY_PRESETS.quality);
    renderer.environment.shadows.technique = 'csm';
    renderer.environment.shadows.cascadeCount = 3;
    renderer.environment.shadows.contactShadowsEnabled = true;
    renderer.environment.volumetricFog.enabled = true;
    renderer.environment.volumetricFog.volumes.push(
      createLocalFogVolume(
        { x: 0, y: 4, z: 0 },
        { x: 10, y: 5, z: 12 },
        { densityMultiplier: 4.5 },
      ),
    );

    const pillarMesh = renderer.uploadMesh(createBoxGeometry({ id: 'int-pillar' }));
    const pillarMat = new Material({ id: 'int-stone', shadingModel: 'pbr', roughness: 0.72 });
    const pillar = scene.createNode({
      id: 'pillar',
      name: 'pillar',
      renderable: { meshId: pillarMesh.id, materialId: pillarMat.id, castShadow: true },
    });
    pillar.transform.position.set(0, 2, -4);
    scene.updateWorldMatrices();

    const vp = computeViewportMetrics(
      { logicalWidth: 1280, logicalHeight: 720, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );
    const camera = new PerspectiveCamera({ fovY: 50 * DEG_TO_RAD, near: 0.2, far: 140 });
    camera.position.set(0, 3, 10);
    camera.lookAt({ x: 0, y: 2, z: -4 });
    camera.applyViewport(vp);

    const activeDecals: DecalDesc[] = [
      {
        id: 'permanent-rune',
        position: { x: 0, y: 0.1, z: -2 },
        size: { x: 4, y: 2, z: 4 },
        pattern: 'rune-circle',
      },
      {
        id: 'temp-scorch',
        position: { x: 2, y: 0.1, z: 0 },
        size: { x: 3, y: 1, z: 3 },
        pattern: 'scorch',
        age: 0.5,
        lifetime: 2.0,
      },
    ];

    const s1 = renderer.renderFrame(
      camera.getViewSnapshot(),
      vp,
      [
        {
          mesh: pillarMesh,
          material: pillarMat,
          worldMatrix: pillar.worldMatrix,
          castShadow: true,
        },
      ],
      undefined,
      0xffffffff,
      [],
      null,
      activeDecals,
    );
    expect(s1.shadowCascades).toBe(3);
    expect(s1.decalCalls).toBe(2);
    expect(backend.postProcessHadVolumetric).toBe(true);
    expect(backend.postProcessHadContactShadows).toBe(true);

    debug.profiler.record({
      frameTimeMs: 16.6,
      renderSubmitMs: s1.renderSubmitTimeMs,
      gpuFrameTimeMs: s1.gpuFrameTimeMs,
      drawCalls: s1.drawCalls,
      triangles: s1.triangles,
      renderTargetSwitches: s1.renderTargetSwitches,
      framebufferCopies: s1.framebufferCopies,
      activeRenderTargets: s1.activeRenderTargets,
      geometryMemoryBytes: s1.geometryMemoryBytes,
      textureMemoryBytes: s1.textureMemoryBytes,
      passTimings: s1.passTimings,
    });

    // Expire temporary scorch decal and verify DecalRenderPass automatically culls it
    const scorch = activeDecals[1];
    if (scorch) {
      activeDecals[1] = { ...scorch, age: 3.0 };
    }
    const s2 = renderer.renderFrame(
      camera.getViewSnapshot(),
      vp,
      [
        {
          mesh: pillarMesh,
          material: pillarMat,
          worldMatrix: pillar.worldMatrix,
          castShadow: true,
        },
      ],
      undefined,
      0xffffffff,
      [],
      null,
      activeDecals,
    );
    expect(s2.decalCalls).toBe(1);
    expect(debug.profiler.formatReport()).toContain('FPS');

    engine.dispose();
  });
});
