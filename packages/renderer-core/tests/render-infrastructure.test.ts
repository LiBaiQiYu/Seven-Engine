import { describe, expect, it } from 'vitest';
import {
  CapabilityRegistry,
  QUALITY_PRESETS,
  computeViewportMetrics,
  resolveQualityProfile,
} from '@ure/core';
import { createBoxGeometry, createPlaneGeometry, createSphereGeometry } from '@ure/geometry';
import { Frustum, Matrix4, Vector3, degToRad } from '@ure/math';
import {
  ForwardRenderer,
  Material,
  MockRenderBackend,
  type RenderCameraView,
  RenderGraph,
  type RenderPass,
  ScreenSpaceDataPipeline,
  TransientRenderTargetPool,
  computeColorPyramidMaxMip,
  createEmptyFrameStats,
} from '@ure/renderer-core';

function createCameraView(eye: Vector3 = new Vector3(0, 3, 10)): RenderCameraView {
  const view = new Matrix4().lookAt(eye, new Vector3(0, 0, 0), Vector3.UP);
  const proj = new Matrix4().perspective(degToRad(50), 16 / 9, 0.2, 100);
  const vp = new Matrix4().multiplyMatrices(proj, view);
  return {
    viewMatrix: view,
    projectionMatrix: proj,
    viewProjectionMatrix: vp,
    frustum: new Frustum().setFromViewProjection(vp),
    worldPosition: eye,
    near: 0.2,
    far: 100,
  };
}

describe('Phase 1 Render Infrastructure (ADR-0019)', () => {
  it('validates RenderGraph DAG, detects missing producers & cycles, and profiles pass CPU/GPU timings', () => {
    const backend = new MockRenderBackend();
    backend.initialize(new CapabilityRegistry());
    backend.simulateGpuTimingEnabled = true;
    backend.simulatedGpuTimings.set('opaque', 1.25);
    backend.simulatedGpuTimings.set('postprocess', 0.85);

    const renderer = new ForwardRenderer(backend);
    const validation = renderer.getRenderGraphValidation();
    expect(validation.valid).toBe(true);
    expect(validation.hazards).toHaveLength(0);
    expect(validation.executionOrder).toContain('opaque');
    expect(validation.executionOrder).toContain('postprocess');

    const box = renderer.uploadMesh(createBoxGeometry({ id: 'rg-box' }));
    const mat = new Material({ id: 'rg-mat', shadingModel: 'pbr' });
    const vp = computeViewportMetrics(
      { logicalWidth: 800, logicalHeight: 600, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );
    const stats = renderer.renderFrame(createCameraView(), vp, [
      { mesh: box, material: mat, worldMatrix: new Matrix4() },
    ]);

    expect(stats.gpuTimingSupported).toBe(true);
    expect(stats.gpuFrameTimeMs).toBeCloseTo(2.1, 4);
    expect(stats.renderTargetSwitches).toBeGreaterThanOrEqual(1);
    const opaqueProfile = stats.passTimings.find((p) => p.name === 'opaque');
    const postProfile = stats.passTimings.find((p) => p.name === 'postprocess');
    expect(opaqueProfile?.executed).toBe(true);
    expect(opaqueProfile?.drawCalls).toBe(1);
    expect(opaqueProfile?.gpuTimeMs).toBeCloseTo(1.25, 4);
    expect(postProfile?.executed).toBe(true);
    expect(postProfile?.gpuTimeMs).toBeCloseTo(0.85, 4);

    // Hazard detection on custom broken RenderGraph (missing producer + duplicate pass)
    const badGraph = new RenderGraph();
    const readerPass: RenderPass = {
      name: 'reader',
      inputs: ['unproduced-resource'],
      outputs: ['out-a'],
      enabled: true,
      execute: () => {},
    };
    const dupPass: RenderPass = {
      name: 'reader',
      inputs: ['out-a'],
      outputs: ['out-b'],
      enabled: true,
      execute: () => {},
    };
    badGraph.registerPass(readerPass).registerPass(dupPass);
    const badResult = badGraph.validate();
    expect(badResult.valid).toBe(false);
    expect(badResult.hazards.some((h) => h.kind === 'missing-producer')).toBe(true);
    expect(badResult.hazards.some((h) => h.kind === 'duplicate-pass-name')).toBe(true);

    renderer.dispose();
  });

  it('reuses pooled TransientRenderTargetPool targets, supports same-frame aliasing, and evicts idle targets after TTL', () => {
    const backend = new MockRenderBackend();
    backend.initialize(new CapabilityRegistry());
    const pool = new TransientRenderTargetPool(backend, 3);

    // Frame 1: acquire & early-release allows same-frame aliasing with 1 allocation
    pool.beginFrame();
    const h1 = pool.acquire({ width: 640, height: 360, colorAttachments: 1, label: 'fx' });
    pool.release(h1);
    const h2 = pool.acquire({ width: 640, height: 360, colorAttachments: 1, label: 'fx' });
    expect(h2.id).toBe(h1.id);
    const h3 = pool.acquire({
      width: 320,
      height: 180,
      colorAttachments: 2,
      generateColorMipmaps: true,
      label: 'pyramid',
    });
    pool.endFrame();

    expect(backend.liveFramebuffers.size).toBe(2);
    expect(pool.getStats().poolHits).toBe(1);
    expect(pool.getStats().poolMisses).toBe(2);
    expect(pool.getStats().estimatedMemoryBytes).toBeGreaterThan(0);

    // Frames 2..5: reuse h1 only; h3 goes idle > 3 frames and gets evicted cleanly
    for (let f = 0; f < 4; f++) {
      pool.beginFrame();
      const reused = pool.acquire({ width: 640, height: 360, colorAttachments: 1 });
      expect(reused.id).toBe(h1.id);
      pool.endFrame();
    }
    expect(pool.getStats().evictions).toBe(1);
    expect(backend.liveFramebuffers.has(h3.id)).toBe(false);
    expect(backend.liveFramebuffers.has(h1.id)).toBe(true);

    pool.disposeAll();
    expect(backend.liveFramebuffers.size).toBe(0);
  });

  it('deduplicates ScreenSpaceDataPipeline snapshots and builds SceneColorPyramid only when rough refraction requests it', () => {
    const backend = new MockRenderBackend();
    backend.initialize(new CapabilityRegistry());
    const stats = createEmptyFrameStats();
    const sceneTarget = backend.createFramebuffer({
      id: '__ure_scene_target__',
      width: 512,
      height: 512,
      colorAttachments: 2,
      depthAttachment: true,
      depthTexture: true,
    });
    const copyTarget = backend.createFramebuffer({
      id: '__ure_scene_copy__',
      width: 512,
      height: 512,
      colorAttachments: 1,
      depthAttachment: true,
      depthTexture: true,
      generateColorMipmaps: true,
    });

    const ss = new ScreenSpaceDataPipeline();
    ss.beginFrame(backend, stats, {
      sceneTarget,
      sceneCopyTarget: copyTarget,
      distortionTarget: null,
      hasSceneSurfaceAttachment: true,
      hasSceneDepthCopy: true,
      sceneColorPyramidEnabled: true,
      sceneColorPyramidMips: computeColorPyramidMaxMip(512, 512),
    });

    // First snapshot copies color+depth; second identical call is a 0-copy cache hit!
    const snap1 = ss.acquireColorSnapshot({ needColor: true, needDepth: true });
    const snap2 = ss.acquireColorSnapshot({ needColor: true, needDepth: true });
    expect(snap1.hasDepthCopy).toBe(true);
    expect(snap2.hasColorPyramid).toBe(false);
    expect(backend.framebufferCopies).toBe(1);
    expect(backend.pyramidCopies).toBe(0);

    // Requesting pyramid triggers mip generation; subsequent dirty mark refreshes snapshot
    const snap3 = ss.acquireColorSnapshot({
      needColor: true,
      needDepth: true,
      needColorPyramid: true,
    });
    expect(snap3.hasColorPyramid).toBe(true);
    expect(snap3.pyramidMaxMip).toBe(5);
    expect(backend.pyramidCopies).toBe(1);

    ss.markSceneColorDirty();
    ss.acquireColorSnapshot({ needColor: true, needDepth: false, needColorPyramid: true });
    expect(backend.framebufferCopies).toBe(3);
    expect(backend.pyramidCopies).toBe(2);
  });

  it('supports premultiplied alpha, doubleSided materials, deterministic transparent/refraction layering, and 4-tier QualityProfile', () => {
    const backend = new MockRenderBackend();
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);

    // Verify 4-tier QualityProfile adaptation (including new ultra tier)
    const ultra = resolveQualityProfile('ultra');
    renderer.applyQualityProfile(ultra);
    expect(renderer.environment.shadows.resolution).toBe(4096);
    expect(renderer.environment.ssr.maxSteps).toBe(64);
    expect(renderer.environment.refraction.sceneColorPyramidEnabled).toBe(true);

    const perf = resolveQualityProfile('performance');
    renderer.environment.ssr.enabled = true;
    renderer.applyQualityProfile(perf);
    expect(renderer.environment.ssr.enabled).toBe(false);
    expect(renderer.environment.refraction.quality).toBe('fallback');
    expect(renderer.environment.refraction.sceneColorPyramidEnabled).toBe(false);

    // Restore quality tier for refraction pyramid + premultiplied blending check
    renderer.applyQualityProfile(QUALITY_PRESETS.quality);

    const plane = renderer.uploadMesh(createPlaneGeometry({ id: 'plane-planar' }));
    const sphere = renderer.uploadMesh(createSphereGeometry({ id: 'sphere-frosted' }));
    const boxA = renderer.uploadMesh(createBoxGeometry({ id: 'box-alpha' }));
    const boxP = renderer.uploadMesh(createBoxGeometry({ id: 'box-premul' }));
    const boxAdd = renderer.uploadMesh(createBoxGeometry({ id: 'box-add' }));

    const planarMat = new Material({
      id: 'mat-planar-water',
      shadingModel: 'pbr',
      transmission: 0.9,
      refractionStyle: 'water',
      roughness: 0.08,
    });
    const frostedMat = new Material({
      id: 'mat-frosted-glass',
      shadingModel: 'pbr',
      transmission: 0.92,
      refractionStyle: 'lens',
      roughness: 0.38,
      doubleSided: true,
    });
    expect(frostedMat.cullMode).toBe('none');

    const alphaMat = new Material({
      id: 'mat-alpha',
      alphaMode: 'blend',
      blendMode: 'alpha',
    });
    const premulMat = new Material({
      id: 'mat-premul',
      alphaMode: 'blend',
      blendMode: 'premultiplied',
    });
    const addMat = new Material({
      id: 'mat-add',
      alphaMode: 'blend',
      blendMode: 'additive',
    });

    const vp = computeViewportMetrics(
      { logicalWidth: 800, logicalHeight: 600, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );
    const samePos = new Matrix4().makeTranslation(0, 0, 0);
    const stats = renderer.renderFrame(createCameraView(), vp, [
      { mesh: sphere, material: frostedMat, worldMatrix: samePos },
      { mesh: plane, material: planarMat, worldMatrix: samePos },
      { mesh: boxAdd, material: addMat, worldMatrix: samePos },
      { mesh: boxP, material: premulMat, worldMatrix: samePos },
      { mesh: boxA, material: alphaMat, worldMatrix: samePos },
    ]);

    expect(stats.refractionCalls).toBe(2);
    expect(stats.transparentCalls).toBe(3);
    expect(stats.sceneColorPyramidMips).toBeGreaterThanOrEqual(4);
    expect(backend.pyramidCopies).toBe(1);

    // Verify deterministic layering: planar water before curved lens; alpha -> premultiplied -> additive
    const drawIds = backend.recordedDraws.map((d) => d.materialId);
    expect(drawIds.indexOf('mat-planar-water')).toBeLessThan(drawIds.indexOf('mat-frosted-glass'));
    expect(drawIds.indexOf('mat-alpha')).toBeLessThan(drawIds.indexOf('mat-premul'));
    expect(drawIds.indexOf('mat-premul')).toBeLessThan(drawIds.indexOf('mat-add'));

    const premulDraw = backend.recordedDraws.find((d) => d.materialId === 'mat-premul');
    expect(premulDraw?.blendMode).toBe('premultiplied');
    const frostedDraw = backend.recordedDraws.find((d) => d.materialId === 'mat-frosted-glass');
    expect(frostedDraw?.sceneColorPyramidMaxMip).toBeGreaterThanOrEqual(4);

    renderer.dispose();
  });
});
