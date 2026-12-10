import { describe, expect, it } from 'vitest';
import { Engine, LogLevel, ManualClock, QUALITY_PRESETS, computeViewportMetrics } from '@ure/core';
import { DEBUG_TOKEN, DebugModule } from '@ure/debug';
import { createBoxGeometry, createSphereGeometry } from '@ure/geometry';
import { Frustum, Matrix4, Vector3, degToRad } from '@ure/math';
import {
  Material,
  MockRenderBackend,
  RENDER_BACKEND_TOKEN,
  RENDERER_TOKEN,
  type RenderCameraView,
  RendererModule,
} from '@ure/renderer-core';

function makeCamera(): RenderCameraView {
  const eye = new Vector3(0, 4, 11);
  const view = new Matrix4().lookAt(eye, new Vector3(0, 0, 0), Vector3.UP);
  const proj = new Matrix4().perspective(degToRad(48), 16 / 9, 0.2, 120);
  const vp = new Matrix4().multiplyMatrices(proj, view);
  return {
    viewMatrix: view,
    projectionMatrix: proj,
    viewProjectionMatrix: vp,
    frustum: new Frustum().setFromViewProjection(vp),
    worldPosition: eye,
    near: 0.2,
    far: 120,
  };
}

describe('Integration: Phase 1 Render Infrastructure & GPU Profiling Pipeline (ADR-0019)', () => {
  it('orchestrates RenderGraph, ScreenSpaceDataPipeline, TransientPool, 4-tier QualityProfile, and FrameProfiler end-to-end', async () => {
    const clock = new ManualClock();
    const backend = new MockRenderBackend();
    backend.simulateGpuTimingEnabled = true;
    backend.simulatedGpuTimings.set('shadow', 0.4);
    backend.simulatedGpuTimings.set('opaque', 1.1);
    backend.simulatedGpuTimings.set('refraction', 0.7);
    backend.simulatedGpuTimings.set('postprocess', 0.9);

    const engine = new Engine({
      config: { logLevel: LogLevel.Error, qualityTier: 'ultra' },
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
      .registerModule(new RendererModule())
      .registerModule(new DebugModule());

    await engine.initialize();

    const renderer = engine.resolve(RENDERER_TOKEN);
    const debug = engine.resolve(DEBUG_TOKEN);
    expect(renderer.getRenderGraphValidation().valid).toBe(true);

    renderer.applyQualityProfile(QUALITY_PRESETS.ultra);
    const box = renderer.uploadMesh(createBoxGeometry({ id: 'int-box' }));
    const orb = renderer.uploadMesh(createSphereGeometry({ id: 'int-orb' }));
    const opaqueMat = new Material({ id: 'int-opaque', shadingModel: 'pbr' });
    const frostedMat = new Material({
      id: 'int-frosted',
      shadingModel: 'pbr',
      transmission: 0.9,
      roughness: 0.35,
    });
    const premulMat = new Material({
      id: 'int-premul',
      alphaMode: 'blend',
      blendMode: 'premultiplied',
    });

    const vp = computeViewportMetrics(
      { logicalWidth: 1280, logicalHeight: 720, devicePixelRatio: 1 },
      QUALITY_PRESETS.ultra,
    );

    for (let f = 0; f < 3; f++) {
      const tmp = renderer.acquireTransientTarget({
        width: 320,
        height: 180,
        colorAttachments: 1,
        label: 'scratch',
      });
      renderer.releaseTransientTarget(tmp);

      const stats = renderer.renderFrame(makeCamera(), vp, [
        { mesh: box, material: opaqueMat, worldMatrix: new Matrix4() },
        { mesh: orb, material: frostedMat, worldMatrix: new Matrix4().makeTranslation(1.5, 0, 0) },
        { mesh: box, material: premulMat, worldMatrix: new Matrix4().makeTranslation(-1.5, 0, 0) },
      ]);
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

    const poolStats = renderer.getTransientPoolStats();
    expect(poolStats.poolHits).toBe(2);
    expect(poolStats.poolMisses).toBe(1);

    const summary = debug.profiler.getSummary();
    expect(summary.sampleCount).toBe(3);
    expect(summary.avgGpuFrameMs).toBeCloseTo(3.1, 4);
    expect(summary.lastFramebufferCopies).toBe(1);
    expect(summary.passSummaries.some((p) => p.name === 'refraction' && p.lastDrawCalls >= 1)).toBe(
      true,
    );
    expect(debug.profiler.formatReport()).toContain('GPU 3.10ms');

    engine.dispose();
  });
});
