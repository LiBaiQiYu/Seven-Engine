import { describe, expect, it } from 'vitest';
import {
  CapabilityRegistry,
  Engine,
  LogLevel,
  ManualClock,
  QUALITY_PRESETS,
  computeViewportMetrics,
} from '@ure/core';
import { createBoxGeometry, createSpriteQuadGeometry } from '@ure/geometry';
import { AABB, Frustum, Matrix4, Vector3, degToRad } from '@ure/math';
import {
  BILLBOARD_INSTANCE_FLOATS,
  ForwardRenderer,
  Material,
  MockRenderBackend,
  RENDERER_TOKEN,
  RENDER_BACKEND_TOKEN,
  type RenderCameraView,
  type RenderSubmissionItem,
  RendererModule,
  computeDirectionalShadowMatrix,
  computeShadowCascadeSplits,
  createPointLight,
} from '@ure/renderer-core';

function createTestCameraView(aspect: number = 16 / 9): RenderCameraView {
  const worldPosition = new Vector3(0, 0, 10);
  const viewMatrix = new Matrix4().lookAt(worldPosition, Vector3.ZERO, Vector3.UP);
  const projectionMatrix = new Matrix4().perspective(degToRad(60), aspect, 0.1, 100);
  const viewProjectionMatrix = new Matrix4().multiplyMatrices(projectionMatrix, viewMatrix);
  const frustum = new Frustum().setFromViewProjection(viewProjectionMatrix);
  return {
    viewMatrix,
    projectionMatrix,
    viewProjectionMatrix,
    frustum,
    worldPosition,
    near: 0.1,
    far: 100,
  };
}

describe('@ure/renderer-core ForwardRenderer, M2 PBR/Shadows/PostProcess & context recovery', () => {
  it('culls off-frustum objects, sorts opaque front-to-back and transparent back-to-front', () => {
    const backend = new MockRenderBackend();
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);
    renderer.environment.shadows.enabled = false;
    renderer.environment.postProcess.enabled = false;

    const boxMesh = createBoxGeometry({ width: 1, height: 1, depth: 1 });
    const spriteMesh = createSpriteQuadGeometry({ width: 1, height: 1 });
    const boxHandle = renderer.uploadMesh(boxMesh);
    const spriteHandle = renderer.uploadMesh(spriteMesh);

    const opaqueMat = new Material({
      id: 'opaque',
      shadingModel: 'pbr',
      alphaMode: 'opaque',
      metallic: 0.8,
      roughness: 0.25,
    });
    const nearTransMat = new Material({
      id: 'trans-near',
      shadingModel: 'unlit',
      alphaMode: 'blend',
    });
    const farTransMat = new Material({
      id: 'trans-far',
      shadingModel: 'unlit',
      alphaMode: 'blend',
    });

    const nearOpaqueMat4 = new Matrix4().makeTranslation(0, 0, 4); // distance 6
    const farOpaqueMat4 = new Matrix4().makeTranslation(0, 0, -4); // distance 14
    const nearTransMat4 = new Matrix4().makeTranslation(0, 0, 5); // distance 5
    const farTransMat4 = new Matrix4().makeTranslation(0, 0, -2); // distance 12
    const culledMat4 = new Matrix4().makeTranslation(500, 0, 0);

    const items: RenderSubmissionItem[] = [
      {
        mesh: boxHandle,
        material: opaqueMat,
        worldMatrix: farOpaqueMat4,
        worldBounds: boxMesh.bounds.clone().transformByMatrix4(farOpaqueMat4),
      },
      {
        mesh: boxHandle,
        material: opaqueMat,
        worldMatrix: nearOpaqueMat4,
        worldBounds: boxMesh.bounds.clone().transformByMatrix4(nearOpaqueMat4),
      },
      {
        mesh: spriteHandle,
        material: nearTransMat,
        worldMatrix: nearTransMat4,
        worldBounds: spriteMesh.bounds.clone().transformByMatrix4(nearTransMat4),
      },
      {
        mesh: spriteHandle,
        material: farTransMat,
        worldMatrix: farTransMat4,
        worldBounds: spriteMesh.bounds.clone().transformByMatrix4(farTransMat4),
      },
      {
        mesh: boxHandle,
        material: opaqueMat,
        worldMatrix: culledMat4,
        worldBounds: boxMesh.bounds.clone().transformByMatrix4(culledMat4),
      },
    ];

    const vp = computeViewportMetrics(
      { logicalWidth: 1280, logicalHeight: 720, devicePixelRatio: 1 },
      QUALITY_PRESETS.balanced,
    );
    const stats = renderer.renderFrame(createTestCameraView(), vp, items);

    expect(stats.submittedObjects).toBe(4);
    expect(stats.culledObjects).toBe(1);
    expect(stats.opaqueCalls).toBe(2);
    expect(stats.transparentCalls).toBe(2);
    expect(stats.shadowDrawCalls).toBe(0);
    expect(stats.postProcessActive).toBe(false);
    expect(stats.drawCalls).toBe(4);
    expect(stats.triangles).toBe(12 + 12 + 2 + 2);
    expect(backend.recordedDraws.every((d) => d.applyOutputEncoding === true)).toBe(true);

    // Opaque drawn first, then transparent back-to-front (far before near)
    expect(backend.recordedDraws.map((d) => d.materialId)).toEqual([
      'opaque',
      'opaque',
      'trans-far',
      'trans-near',
    ]);

    renderer.dispose();
    expect(backend.liveMeshes.size).toBe(0);
  });

  it('executes ShadowRenderPass for casters, PostProcessRenderPass to backbuffer, and links QualityProfile', () => {
    const backend = new MockRenderBackend();
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);

    const boxHandle = renderer.uploadMesh(createBoxGeometry());
    const normalTex = renderer.createNormalMapTexture('bevel-normal', 32, 4, 2.0);
    expect(normalTex.width).toBe(32);

    const casterMat = new Material({
      id: 'caster',
      shadingModel: 'pbr',
      metallic: 0.9,
      roughness: 0.2,
      normalTexture: normalTex,
      castShadow: true,
      receiveShadow: true,
    });
    const groundMat = new Material({
      id: 'ground',
      shadingModel: 'pbr',
      castShadow: false,
      receiveShadow: true,
    });

    renderer.environment.pointLights.push(
      createPointLight({ x: 2, y: 2, z: 2 }, { r: 1, g: 0.7, b: 0.3, a: 1 }, 8, 12, 'warm'),
    );

    const lightVP = computeDirectionalShadowMatrix(
      renderer.environment.sun.direction,
      renderer.environment.shadows,
      new Matrix4(),
    );
    expect(lightVP.elements.every((n) => Number.isFinite(n))).toBe(true);

    const vp = computeViewportMetrics(
      { logicalWidth: 800, logicalHeight: 600, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );
    renderer.applyQualityProfile(QUALITY_PRESETS.quality);
    const qualityStats = renderer.renderFrame(createTestCameraView(), vp, [
      { mesh: boxHandle, material: casterMat, worldMatrix: new Matrix4() },
      { mesh: boxHandle, material: groundMat, worldMatrix: new Matrix4() },
    ]);

    expect(qualityStats.shadowResolution).toBe(2048);
    expect(qualityStats.shadowDrawCalls).toBe(1); // only casterMat casts shadows
    expect(qualityStats.opaqueCalls).toBe(2);
    expect(qualityStats.postProcessActive).toBe(true);
    expect(qualityStats.drawCalls).toBe(4); // 1 shadow + 2 opaque + 1 postprocess
    expect(backend.recordedShadowDraws).toBe(1);
    expect(backend.postProcessPassesExecuted).toBe(1);
    expect(backend.recordedDraws.every((d) => d.applyOutputEncoding === false)).toBe(true);
    expect(backend.recordedDraws.every((d) => d.hadShadowMap === true)).toBe(true);

    // Switch to performance tier -> 512px shadows, PCF off, postProcess off
    renderer.applyQualityProfile(QUALITY_PRESETS.performance);
    const perfStats = renderer.renderFrame(createTestCameraView(), vp, [
      { mesh: boxHandle, material: casterMat, worldMatrix: new Matrix4() },
    ]);
    expect(perfStats.shadowResolution).toBe(512);
    expect(renderer.environment.shadows.pcfEnabled).toBe(false);
    expect(perfStats.postProcessActive).toBe(false);
    expect(backend.recordedDraws.every((d) => d.applyOutputEncoding === true)).toBe(true);

    renderer.dispose();
    expect(backend.liveShadowMaps.size).toBe(0);
    expect(backend.liveFramebuffers.size).toBe(0);
  });

  it('survives graphics context loss and automatically rebuilds tracked GPU resources on restore', () => {
    const backend = new MockRenderBackend();
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);

    const box = renderer.uploadMesh(createBoxGeometry());
    const tex = renderer.createCheckerTexture('checker', 16, 4);
    const fbo = renderer.createFramebuffer({ id: 'offscreen', width: 256, height: 256 });
    const mat = new Material({ id: 'm', baseColorTexture: tex });

    expect(backend.liveMeshes.has(box.id)).toBe(true);
    expect(backend.liveTextures.has(tex.id)).toBe(true);
    expect(backend.liveFramebuffers.has(fbo.id)).toBe(true);

    const vp = computeViewportMetrics(
      { logicalWidth: 800, logicalHeight: 600, devicePixelRatio: 1 },
      QUALITY_PRESETS.balanced,
    );

    // Simulate context lost -> resources wiped, renderFrame safely no-ops
    backend.simulateContextLost();
    expect(backend.liveMeshes.size).toBe(0);
    const lostStats = renderer.renderFrame(createTestCameraView(), vp, [
      {
        mesh: box,
        material: mat,
        worldMatrix: new Matrix4(),
        worldBounds: new AABB({ x: -1, y: -1, z: -1 }, { x: 1, y: 1, z: 1 }),
      },
    ]);
    expect(lostStats.drawCalls).toBe(0);

    // Restore -> ForwardRenderer automatically recreates mesh, texture, framebuffer, shadowMap & sceneTarget
    backend.simulateContextRestored();
    expect(backend.liveMeshes.has(box.id)).toBe(true);
    expect(backend.liveTextures.has(tex.id)).toBe(true);
    expect(backend.liveFramebuffers.has(fbo.id)).toBe(true);

    const restoredStats = renderer.renderFrame(createTestCameraView(), vp, [
      { mesh: box, material: mat, worldMatrix: new Matrix4() },
    ]);
    expect(restoredStats.opaqueCalls).toBe(1);
    expect(restoredStats.shadowDrawCalls).toBe(1);
    expect(restoredStats.postProcessActive).toBe(true);
    expect(backend.liveShadowMaps.size).toBe(1);

    renderer.dispose();
    expect(backend.liveMeshes.size).toBe(0);
    expect(backend.liveTextures.size).toBe(0);
    expect(backend.liveFramebuffers.size).toBe(0);
    expect(backend.liveShadowMaps.size).toBe(0);
  });

  it('wires RendererModule to Engine viewport resize and quality events via RENDER_BACKEND_TOKEN', async () => {
    const backend = new MockRenderBackend();
    const engine = new Engine({
      config: {
        logLevel: LogLevel.Silent,
        qualityTier: 'balanced',
        initialViewport: { logicalWidth: 1000, logicalHeight: 500, devicePixelRatio: 2 },
      },
      clock: new ManualClock(0),
    });

    engine.registerModule(new RendererModule()).registerModule({
      name: 'mock-backend',
      provides: [RENDER_BACKEND_TOKEN],
      initialize: (ctx) => {
        backend.initialize(ctx.capabilities);
        ctx.registerService(RENDER_BACKEND_TOKEN, backend);
      },
      dispose: () => backend.dispose(),
    });

    await engine.initialize();
    const renderer = engine.resolve(RENDERER_TOKEN);
    expect(renderer.backend).toBe(backend);
    expect(renderer.environment.shadows.resolution).toBe(1024);
    expect(renderer.environment.postProcess.enabled).toBe(true);
    expect(backend.lastResize).toEqual({ width: 2000, height: 1000 });

    engine.resizeViewport({ logicalWidth: 390, logicalHeight: 844, devicePixelRatio: 3 });
    expect(backend.lastResize).toEqual({ width: 780, height: 1688 });

    engine.setQualityTier('performance');
    expect(renderer.environment.shadows.resolution).toBe(512);
    expect(renderer.environment.postProcess.enabled).toBe(false);
    expect(backend.lastResize).toEqual({
      width: Math.round(390 * 1.5 * 0.85),
      height: Math.round(844 * 1.5 * 0.85),
    });

    engine.dispose();
    expect(backend.isDisposed).toBe(true);
  });

  it('executes ParticleRenderPass GPU-instanced billboards and computes PSSM shadow cascades', () => {
    const backend = new MockRenderBackend();
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);
    renderer.environment.shadows.enabled = false;
    renderer.environment.postProcess.enabled = false;

    const batchData = new Float32Array(12 * BILLBOARD_INSTANCE_FLOATS);
    const vp = computeViewportMetrics(
      { logicalWidth: 800, logicalHeight: 600, devicePixelRatio: 1 },
      QUALITY_PRESETS.balanced,
    );
    const stats = renderer.renderFrame(createTestCameraView(), vp, [], undefined, 0xffffffff, [
      { id: 'sparks', instanceData: batchData, instanceCount: 12, blendMode: 'additive' },
    ]);

    expect(stats.instancedBillboardCalls).toBe(1);
    expect(stats.instancedBillboards).toBe(12);
    expect(stats.triangles).toBe(24);
    expect(backend.recordedBillboardInstances).toBe(12);

    const splits = computeShadowCascadeSplits(0.1, 100, 3, 0.65);
    expect(splits).toHaveLength(3);
    expect(splits[0]?.near).toBeCloseTo(0.1, 5);
    expect(splits[2]?.far).toBeCloseTo(100, 5);
    expect(splits[0]?.far).toBeLessThan(splits[1]?.far ?? 0);
    expect(splits[1]?.far).toBeLessThan(splits[2]?.far ?? 0);

    renderer.dispose();
  });

  it('executes RefractionRenderPass with on-demand scene snapshot, Depth Pre-Pass, and QualityProfile degradation', () => {
    const backend = new MockRenderBackend();
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);
    const box = renderer.uploadMesh(createBoxGeometry({ id: 'refract-box' }));

    const opaqueMat = new Material({ id: 'ground-pbr', shadingModel: 'pbr' });
    const cloakMat = new Material({
      id: 'cloak-lens',
      shadingModel: 'pbr',
      transmission: 0.9,
      ior: 1.32,
      refractionThickness: 0.85,
      chromaticDispersion: 0.45,
      refractionDepthPrePass: true,
    });
    expect(opaqueMat.isRefractive).toBe(false);
    expect(cloakMat.isRefractive).toBe(true);
    expect(cloakMat.isTransparent).toBe(false);

    const vp = computeViewportMetrics(
      { logicalWidth: 800, logicalHeight: 600, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );

    // 1. No refractive objects -> 0 framebuffer copies, 0 refraction draws
    renderer.applyQualityProfile(QUALITY_PRESETS.quality);
    const opaqueOnly = renderer.renderFrame(createTestCameraView(), vp, [
      { mesh: box, material: opaqueMat, worldMatrix: new Matrix4() },
    ]);
    expect(opaqueOnly.refractionCalls).toBe(0);
    expect(backend.framebufferCopies).toBe(0);

    // 2. Refractive object in 'quality' tier -> full-res snapshot + depth pre-pass + refraction draw
    const fullStats = renderer.renderFrame(createTestCameraView(), vp, [
      { mesh: box, material: opaqueMat, worldMatrix: new Matrix4().makeTranslation(0, 0, -2) },
      { mesh: box, material: cloakMat, worldMatrix: new Matrix4() },
    ]);
    expect(renderer.environment.refraction.quality).toBe('full');
    expect(fullStats.opaqueCalls).toBe(1);
    expect(fullStats.refractionCalls).toBe(1);
    expect(backend.framebufferCopies).toBe(1);
    expect(backend.recordedDepthPrePassDraws).toBe(1);
    expect(backend.recordedRefractionDraws).toBe(1);

    // 3. 'balanced' tier -> half-res snapshot
    renderer.applyQualityProfile(QUALITY_PRESETS.balanced);
    expect(renderer.environment.refraction.quality).toBe('half');
    renderer.renderFrame(createTestCameraView(), vp, [
      { mesh: box, material: cloakMat, worldMatrix: new Matrix4() },
    ]);
    expect(backend.framebufferCopies).toBe(1);

    // 4. 'performance' tier -> fallback mode (0 FBO snapshot copies, Fresnel cloak fallback)
    renderer.applyQualityProfile(QUALITY_PRESETS.performance);
    expect(renderer.environment.refraction.quality).toBe('fallback');
    const perfStats = renderer.renderFrame(createTestCameraView(), vp, [
      { mesh: box, material: cloakMat, worldMatrix: new Matrix4() },
    ]);
    expect(perfStats.refractionCalls).toBe(1);
    expect(backend.framebufferCopies).toBe(0);

    // 5. Distortion proxy mesh routes through DistortionRenderPass -> PostProcess distortion resolve
    renderer.applyQualityProfile(QUALITY_PRESETS.quality);
    const lensMat = new Material({
      id: 'singularity-lens',
      shadingModel: 'distortion',
      distortionStrength: 1.5,
      distortionSwirl: 3.0,
      distortionHorizonRadius: 0.25,
    });
    expect(lensMat.isDistortion).toBe(true);
    expect(lensMat.isRefractive).toBe(false);
    expect(lensMat.isTransparent).toBe(false);

    const distStats = renderer.renderFrame(createTestCameraView(), vp, [
      { mesh: box, material: opaqueMat, worldMatrix: new Matrix4().makeTranslation(0, 0, -2) },
      { mesh: box, material: lensMat, worldMatrix: new Matrix4() },
    ]);
    expect(distStats.distortionCalls).toBe(1);
    expect(backend.recordedDistortionDraws).toBe(1);
    expect(backend.postProcessHadDistortion).toBe(true);

    // Performance tier skips distortion buffer gracefully
    renderer.applyQualityProfile(QUALITY_PRESETS.performance);
    const perfDist = renderer.renderFrame(createTestCameraView(), vp, [
      { mesh: box, material: lensMat, worldMatrix: new Matrix4() },
    ]);
    expect(perfDist.distortionCalls).toBe(0);

    renderer.dispose();
    expect(backend.liveFramebuffers.size).toBe(0);
  });

  it('supports water/shield optical styles, heatwave ring priority, and zero-redundant-copy soft particles (ADR-0016)', () => {
    const backend = new MockRenderBackend();
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);
    renderer.applyQualityProfile(QUALITY_PRESETS.quality);

    const mesh = renderer.uploadMesh(createBoxGeometry({ id: 'adr16-mesh' }));
    const waterMat = new Material({
      id: 'water-planar',
      shadingModel: 'pbr',
      transmission: 0.92,
      ior: 1.33,
      refractionStyle: 'water',
      refractionDepthPrePass: false,
      depthAbsorption: 1.8,
      intersectionEdgeWidth: 0.35,
      intersectionEdgeIntensity: 1.1,
    });
    const shieldMat = new Material({
      id: 'shield-bubble',
      shadingModel: 'pbr',
      transmission: 0.9,
      ior: 1.2,
      refractionStyle: 'shield',
      refractionDepthPrePass: false,
      intersectionEdgeWidth: 0.72,
      intersectionEdgeIntensity: 2.2,
    });
    const heatwaveMat = new Material({
      id: 'heatwave',
      shadingModel: 'distortion',
      distortionMode: 'heatwave',
      distortionNoiseScale: 1.5,
      distortionStrength: 2.0,
      distortionRingColor: { r: 1, g: 0.4, b: 0.1, a: 1 },
      distortionRingIntensity: 0,
    });
    const blackHoleMat = new Material({
      id: 'blackhole',
      shadingModel: 'distortion',
      distortionMode: 'vortex',
      distortionStrength: 2.0,
      distortionRingColor: { r: 0.44, g: 0.22, b: 1.18, a: 1 },
      distortionRingIntensity: 1.85,
    });

    const softData = new Float32Array(8 * BILLBOARD_INSTANCE_FLOATS);
    const softBatch = {
      id: 'soft-mist',
      instanceData: softData,
      instanceCount: 8,
      blendMode: 'alpha' as const,
      softFadeDistance: 1.2,
    };

    const vp = computeViewportMetrics(
      { logicalWidth: 800, logicalHeight: 600, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );

    // 1. Water + Shield + Soft Particles + BlackHole + Heatwave in the SAME frame:
    // RefractionRenderPass copies color+depth once, ParticleRenderPass reuses that exact depth copy (0 extra blit)!
    const combinedStats = renderer.renderFrame(
      createTestCameraView(),
      vp,
      [
        { mesh, material: waterMat, worldMatrix: new Matrix4() },
        { mesh, material: shieldMat, worldMatrix: new Matrix4().makeTranslation(1, 0, 0) },
        { mesh, material: blackHoleMat, worldMatrix: new Matrix4().makeTranslation(2, 0, 0) },
        { mesh, material: heatwaveMat, worldMatrix: new Matrix4().makeTranslation(-2, 0, 0) },
      ],
      undefined,
      0xffffffff,
      [softBatch],
    );
    expect(combinedStats.refractionCalls).toBe(2);
    expect(combinedStats.distortionCalls).toBe(2);
    expect(backend.framebufferCopies).toBe(1);
    expect(backend.recordedSoftBillboardBatches).toBe(1);
    // Zero-intensity heatwave never overwrites Black Hole's violet Einstein ring color
    expect(backend.lastPostProcessDistortion?.ringColor.b).toBeCloseTo(1.18, 2);
    expect(backend.lastPostProcessDistortion?.ringIntensity).toBeCloseTo(1.85, 2);

    // 2. Standalone soft particles (no refractive meshes) trigger a single depth-only copy
    renderer.renderFrame(createTestCameraView(), vp, [], undefined, 0xffffffff, [softBatch]);
    expect(backend.framebufferCopies).toBe(1);
    expect(backend.recordedSoftBillboardBatches).toBe(1);

    // 3. Hard particles (softFadeDistance omitted/0) trigger zero depth copies
    renderer.renderFrame(createTestCameraView(), vp, [], undefined, 0xffffffff, [
      { id: 'hard', instanceData: softData, instanceCount: 8, blendMode: 'additive' },
    ]);
    expect(backend.framebufferCopies).toBe(0);
    expect(backend.recordedSoftBillboardBatches).toBe(0);

    renderer.dispose();
    expect(backend.liveFramebuffers.size).toBe(0);
  });

  it('routes shadingModel: water through WaterRenderPass and activates UnderwaterPostProcess (ADR-0017)', () => {
    const backend = new MockRenderBackend();
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);
    renderer.applyQualityProfile(QUALITY_PRESETS.quality);

    const mesh = renderer.uploadMesh(createBoxGeometry({ id: 'water-plane' }));
    const waterMat = new Material({ id: 'ocean-mat', shadingModel: 'water' });
    expect(waterMat.isWater).toBe(true);
    expect(waterMat.isRefractive).toBe(false);
    expect(waterMat.isTransparent).toBe(false);
    expect(waterMat.water).not.toBeNull();

    const vp = computeViewportMetrics(
      { logicalWidth: 800, logicalHeight: 600, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );
    renderer.environment.underwater.enabled = true;
    renderer.environment.underwater.submersion = 0.85;

    const stats = renderer.renderFrame(createTestCameraView(), vp, [
      { mesh, material: waterMat, worldMatrix: new Matrix4() },
    ]);
    expect(stats.waterCalls).toBe(1);
    expect(backend.recordedWaterDraws).toBe(1);
    expect(backend.framebufferCopies).toBe(1);
    expect(backend.postProcessHadUnderwater).toBe(true);

    renderer.dispose();
    expect(backend.liveFramebuffers.size).toBe(0);
  });

  it('allocates dual MRT scene target on demand for SSR and scales with QualityProfile (ADR-0018)', () => {
    const backend = new MockRenderBackend();
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);
    const mesh = renderer.uploadMesh(createBoxGeometry({ id: 'ssr-floor' }));
    const wetFloorMat = new Material({
      id: 'wet-floor',
      shadingModel: 'pbr',
      metallic: 0.1,
      roughness: 0.82,
      wetness: 0.9,
      wetPuddleScale: 0.45,
      ssrIntensity: 1.4,
    });
    expect(wetFloorMat.wetness).toBeCloseTo(0.9, 4);
    expect(wetFloorMat.wetPuddleScale).toBeCloseTo(0.45, 4);
    expect(wetFloorMat.ssrIntensity).toBeCloseTo(1.4, 4);

    const vp = computeViewportMetrics(
      { logicalWidth: 800, logicalHeight: 600, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );

    // 1. SSR disabled by default -> 1 color attachment, zero SSR post-process overhead
    expect(renderer.environment.ssr.enabled).toBe(false);
    renderer.renderFrame(createTestCameraView(), vp, [
      { mesh, material: wetFloorMat, worldMatrix: new Matrix4() },
    ]);
    expect(backend.lastSceneTargetColorAttachments).toBe(1);
    expect(backend.postProcessHadSsr).toBe(false);

    // 2. Enable SSR -> scene FBO upgrades automatically to 2 MRT attachments + passes SSR input
    renderer.environment.ssr.enabled = true;
    renderer.applyQualityProfile(QUALITY_PRESETS.quality);
    expect(renderer.environment.ssr.halfResolution).toBe(false);
    expect(renderer.environment.ssr.maxSteps).toBe(48);
    renderer.renderFrame(createTestCameraView(), vp, [
      { mesh, material: wetFloorMat, worldMatrix: new Matrix4() },
    ]);
    expect(backend.lastSceneTargetColorAttachments).toBe(2);
    expect(backend.postProcessHadSsr).toBe(true);

    // 3. Balanced tier drops SSR to half-resolution 32 steps
    renderer.applyQualityProfile(QUALITY_PRESETS.balanced);
    expect(renderer.environment.ssr.halfResolution).toBe(true);
    expect(renderer.environment.ssr.maxSteps).toBe(32);

    // 4. Performance tier disables SSR completely
    renderer.applyQualityProfile(QUALITY_PRESETS.performance);
    expect(renderer.environment.ssr.enabled).toBe(false);

    renderer.dispose();
    expect(backend.liveFramebuffers.size).toBe(0);
  });
});
