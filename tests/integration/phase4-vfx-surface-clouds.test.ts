import { describe, expect, it } from 'vitest';
import { PerspectiveCamera } from '@ure/camera';
import { Engine, LogLevel, ManualClock, QUALITY_PRESETS, computeViewportMetrics } from '@ure/core';
import { DEBUG_TOKEN, DebugModule } from '@ure/debug';
import { createBoxGeometry, createSphereGeometry } from '@ure/geometry';
import { DEG_TO_RAD } from '@ure/math';
import {
  Material,
  MockRenderBackend,
  RENDER_BACKEND_TOKEN,
  RENDERER_TOKEN,
  RendererModule,
  createDissolveParams,
  createHologramParams,
  createSubsurfaceParams,
} from '@ure/renderer-core';
import { SCENE_TOKEN, SceneModule } from '@ure/scene';
import {
  VFX_TOKEN,
  VfxModule,
  createArcanePortalRecipe,
  createEnergyBeamRecipe,
  createShockwaveNovaRecipe,
} from '@ure/vfx';

describe('Integration: Phase 4 Composable VFX, Surface FX (SSS/Dissolve/Hologram), Portals & Volumetric Clouds (ADR-0022)', () => {
  it('orchestrates @ure/vfx recipes alongside SSS, Dissolve, Hologram materials and volumetric sky clouds end-to-end', async () => {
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
      .registerModule(new VfxModule())
      .registerModule(new DebugModule());

    await engine.initialize();

    const scene = engine.resolve(SCENE_TOKEN);
    const renderer = engine.resolve(RENDERER_TOKEN);
    const vfx = engine.resolve(VFX_TOKEN);
    const debug = engine.resolve(DEBUG_TOKEN);

    renderer.environment.sky.enabled = true;
    renderer.environment.sky.cloudsEnabled = true;
    renderer.environment.sky.cloudCoverage = 0.52;
    renderer.environment.sky.cloudDensity = 0.88;
    renderer.environment.sky.cloudTime = 0;
    renderer.environment.sky.cloudShadowStrength = 0.35;
    renderer.environment.volumetricFog.enabled = true;

    const sphereMesh = renderer.uploadMesh(createSphereGeometry({ id: 'p4-sss-sphere' }));
    const boxMesh = renderer.uploadMesh(createBoxGeometry({ id: 'p4-dissolve-box' }));

    const sssMat = new Material({
      id: 'p4-jade-sss',
      shadingModel: 'pbr',
      roughness: 0.24,
      subsurface: createSubsurfaceParams({
        color: { r: 0.2, g: 0.92, b: 0.54, a: 1 },
        strength: 0.95,
      }),
    });
    const dissolveMat = new Material({
      id: 'p4-molten-dissolve',
      shadingModel: 'pbr',
      dissolve: createDissolveParams({
        progress: 0.42,
        edgeWidth: 0.09,
        edgeIntensity: 4.5,
      }),
    });
    const holoMat = new Material({
      id: 'p4-cyan-hologram',
      shadingModel: 'pbr',
      hologram: createHologramParams({
        strength: 0.96,
        scanlineDensity: 24,
        phase: 1.2,
      }),
    });

    const nSss = scene.createNode({ id: 'sss-node', name: 'sss-node' });
    nSss.transform.position.set(-4, 1.5, 0);
    const nDis = scene.createNode({ id: 'dis-node', name: 'dis-node' });
    nDis.transform.position.set(2, 1.5, 0);
    const nHol = scene.createNode({ id: 'hol-node', name: 'hol-node' });
    nHol.transform.position.set(5, 1.5, 0);
    scene.updateWorldMatrices();

    vfx.spawn(createArcanePortalRecipe({ radius: 2.2 }), {
      position: { x: 0, y: 0, z: -4 },
      seed: 11,
    });
    vfx.spawn(createEnergyBeamRecipe(), {
      position: { x: -4, y: 4, z: -2 },
      targetPosition: { x: 4, y: 4, z: -2 },
      seed: 22,
    });
    vfx.spawn(createShockwaveNovaRecipe(), { position: { x: 0, y: 0, z: 1 }, seed: 33 });

    const vp = computeViewportMetrics(
      { logicalWidth: 1280, logicalHeight: 720, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );
    const camera = new PerspectiveCamera({ fovY: 46 * DEG_TO_RAD, near: 0.15, far: 120 });
    camera.position.set(0, 4.2, 11);
    camera.lookAt({ x: 0, y: 1.8, z: -1 });
    camera.applyViewport(vp);

    // Step 0.5s through Engine / VfxManager and feed VfxFrameOutputs cleanly into ForwardRenderer
    for (let f = 0; f < 10; f++) {
      vfx.update(0.05);
      renderer.environment.sky.cloudTime = (renderer.environment.sky.cloudTime ?? 0) + 0.05;
      const out = vfx.collectOutputs();
      renderer.environment.volumetricFog.volumes.length = 0;
      for (const vol of out.fogVolumes) renderer.environment.volumetricFog.volumes.push(vol);

      const stats = renderer.renderFrame(
        camera.getViewSnapshot(),
        vp,
        [
          { mesh: sphereMesh, material: sssMat, worldMatrix: nSss.worldMatrix, castShadow: true },
          { mesh: boxMesh, material: dissolveMat, worldMatrix: nDis.worldMatrix, castShadow: true },
          { mesh: sphereMesh, material: holoMat, worldMatrix: nHol.worldMatrix, castShadow: false },
          ...out.submissions,
        ],
        undefined,
        0xffffffff,
        out.billboards,
        out.beamLines,
        out.decals,
      );

      expect(stats.opaqueCalls).toBe(3);
      expect(stats.refractionCalls).toBe(1); // ArcanePortal disc
      expect(stats.distortionCalls).toBe(1); // ShockwaveNova distortion proxy
      expect(stats.decalCalls).toBe(2); // Portal rune + Shockwave scorch
      expect(stats.instancedBillboardCalls).toBe(3); // standard + stretched spark + electric beam nodes
      expect(stats.skyRendered).toBe(true);
      debug.profiler.record({
        frameTimeMs: 16.6,
        renderSubmitMs: stats.renderSubmitTimeMs,
        drawCalls: stats.drawCalls,
        triangles: stats.triangles,
      });
    }

    // Advance 2.5s more: ShockwaveNova auto-expires while Portal + EnergyBeam continue
    for (let f = 0; f < 50; f++) vfx.update(0.05);
    const postOut = vfx.collectOutputs();
    expect(vfx.activeCount).toBe(2);
    expect(postOut.fogVolumes.length).toBe(0);
    expect(postOut.beamLines).not.toBeNull();
    expect(debug.profiler.getSummary().sampleCount).toBe(10);

    engine.dispose();
  });
});
