import { describe, expect, it } from 'vitest';
import { PerspectiveCamera } from '@ure/camera';
import { Engine, LogLevel, ManualClock, QUALITY_PRESETS, computeViewportMetrics } from '@ure/core';
import { DEBUG_TOKEN, DebugModule } from '@ure/debug';
import { createSphereGeometry } from '@ure/geometry';
import { DEG_TO_RAD } from '@ure/math';
import {
  Material,
  MockRenderBackend,
  RENDER_BACKEND_TOKEN,
  RENDERER_TOKEN,
  RendererModule,
  bakeIrradianceVolume,
  createIrradianceVolume,
  sampleIrradianceVolume,
} from '@ure/renderer-core';
import { SCENE_TOKEN, SceneModule } from '@ure/scene';

describe('Integration: Phase 3 L2 SH Light Probe GI, TAA & Cinematic PostFX Pipeline (ADR-0021)', () => {
  it('runs deterministic multi-frame TAA jitter, dynamic SH probe re-baking, and DOF end-to-end', async () => {
    const backend = new MockRenderBackend();
    const engine = new Engine({
      config: {
        logLevel: LogLevel.Error,
        qualityTier: 'quality',
        initialViewport: { logicalWidth: 1280, logicalHeight: 720, devicePixelRatio: 1 },
      },
      clock: new ManualClock(),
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

    const vol = createIrradianceVolume({
      id: 'int-cornell-gi',
      boundsMin: { x: -6, y: 0.5, z: -6 },
      boundsMax: { x: 6, y: 5.5, z: 6 },
      gridX: 6,
      gridY: 3,
      gridZ: 6,
    });
    bakeIrradianceVolume(vol, {
      sunDirection: { x: 0.3, y: 0.85, z: 0.25 },
      sunColor: { r: 1, g: 0.94, b: 0.86, a: 1 },
      sunIntensity: 2.6,
      skyColor: { r: 0.48, g: 0.58, b: 0.72, a: 1 },
      groundColor: { r: 0.16, g: 0.16, b: 0.18, a: 1 },
      ambientIntensity: 0.34,
      bounceSurfaces: [
        {
          position: { x: -6.8, y: 2.6, z: 0 },
          normal: { x: 1, y: 0, z: 0 },
          albedo: { r: 0.95, g: 0.1, b: 0.08, a: 1 },
          radius: 10,
          strength: 2.0,
          sunCoupled: true,
        },
      ],
    });

    renderer.environment.gi.enabled = true;
    renderer.environment.gi.volume = vol;
    renderer.environment.taa.enabled = true;
    renderer.environment.postProcess.dofEnabled = true;
    renderer.environment.postProcess.chromaticAberration = 0.15;

    const orbMesh = renderer.uploadMesh(createSphereGeometry({ id: 'int-marble-orb' }));
    const orbMat = new Material({ id: 'int-marble', shadingModel: 'pbr', roughness: 0.65 });
    const orb = scene.createNode({
      id: 'marble-orb',
      name: 'marble-orb',
      renderable: { meshId: orbMesh.id, materialId: orbMat.id, castShadow: true },
    });
    orb.transform.position.set(-3.5, 2.0, 0);
    scene.updateWorldMatrices();

    const vp = computeViewportMetrics(
      { logicalWidth: 1280, logicalHeight: 720, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );
    const camera = new PerspectiveCamera({ fovY: 46 * DEG_TO_RAD, near: 0.15, far: 80 });
    camera.position.set(0, 2.4, 10);
    camera.lookAt({ x: 0, y: 2.0, z: 0 });
    camera.applyViewport(vp);

    for (let f = 0; f < 4; f++) {
      const stats = renderer.renderFrame(camera.getViewSnapshot(), vp, [
        { mesh: orbMesh, material: orbMat, worldMatrix: orb.worldMatrix, castShadow: true },
      ]);
      expect(stats.taaActive).toBe(true);
      expect(stats.giActive).toBe(true);
      debug.profiler.record({
        frameTimeMs: 16.6,
        renderSubmitMs: stats.renderSubmitTimeMs,
        gpuFrameTimeMs: stats.gpuFrameTimeMs,
        drawCalls: stats.drawCalls,
        triangles: stats.triangles,
        renderTargetSwitches: stats.renderTargetSwitches,
        framebufferCopies: stats.framebufferCopies,
        activeRenderTargets: stats.activeRenderTargets,
        geometryMemoryBytes: stats.geometryMemoryBytes,
        textureMemoryBytes: stats.textureMemoryBytes,
        passTimings: stats.passTimings,
      });
    }

    expect(backend.postProcessHadTaa).toBe(true);
    expect(backend.postProcessHadDof).toBe(true);
    const probeCheck = sampleIrradianceVolume(
      vol,
      { x: -3.5, y: 2.0, z: 0 },
      { x: -1, y: 0, z: 0 },
      { r: 0, g: 0, b: 0, skyVisibility: 1 },
    );
    expect(probeCheck.r).toBeGreaterThan(probeCheck.b);
    expect(debug.profiler.getSummary().sampleCount).toBe(4);

    engine.dispose();
  });
});
