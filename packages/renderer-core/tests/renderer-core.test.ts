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
});
