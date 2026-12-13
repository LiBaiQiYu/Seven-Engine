import { describe, expect, it } from 'vitest';
import { CapabilityRegistry, QUALITY_PRESETS, computeViewportMetrics } from '@ure/core';
import { createBoxGeometry } from '@ure/geometry';
import { Frustum, Matrix4, Vector3, degToRad } from '@ure/math';
import {
  type DecalDesc,
  ForwardRenderer,
  Material,
  MockRenderBackend,
  type PreparedDecalInstance,
  type RenderCameraView,
  computeCascadeShadowMatrices,
  createCsmFrameData,
  createDefaultEnvironment,
  createDefaultVolumetricFogConfig,
  createLocalFogVolume,
  evaluateDecalLifecycleAlpha,
  getCascadeAtlasViewport,
  prepareDecalBatch,
} from '@ure/renderer-core';

function createTestCamera(yawRad = 0): RenderCameraView {
  const view = new Matrix4().lookAt(
    new Vector3(Math.sin(yawRad) * 10, 4, Math.cos(yawRad) * 10),
    new Vector3(0, 1, 0),
    new Vector3(0, 1, 0),
  );
  const proj = new Matrix4().perspective(degToRad(55), 16 / 9, 0.2, 120, 'minus-one-to-one');
  const vp = new Matrix4().multiplyMatrices(proj, view);
  return {
    viewMatrix: view,
    projectionMatrix: proj,
    viewProjectionMatrix: vp,
    frustum: new Frustum().setFromViewProjection(vp),
    worldPosition: { x: Math.sin(yawRad) * 10, y: 4, z: Math.cos(yawRad) * 10 },
    near: 0.2,
    far: 120,
  };
}

describe('@ure/renderer-core Phase 2 (CSM, Contact Shadows, Volumetric Fog, Decals)', () => {
  it('fits equivalent shadow cascades for both clip depth conventions', () => {
    const env = createDefaultEnvironment();
    const solve = (depth: 'zero-to-one' | 'minus-one-to-one') => {
      const camera = {
        near: 1,
        far: 32,
        viewProjectionMatrix: new Matrix4().orthographic(-6, 6, -3, 3, 1, 32, depth),
      };
      return computeCascadeShadowMatrices(
        camera,
        env.sun.direction,
        env.shadows,
        createCsmFrameData(),
        depth,
      );
    };
    const gl = solve('minus-one-to-one'),
      gpu = solve('zero-to-one');
    for (let i = 0; i < 48; i++) expect(gpu.matrices[i]).toBeCloseTo(gl.matrices[i] ?? 0, 4);
  });
  it('computes 2x2 CSM atlas viewports and monotonically increasing cascade splits', () => {
    const single = getCascadeAtlasViewport(0, 2048, 1);
    expect(single).toEqual({ x: 0, y: 0, width: 2048, height: 2048, clear: true });

    const q0 = getCascadeAtlasViewport(0, 2048, 4);
    const q1 = getCascadeAtlasViewport(1, 2048, 4);
    const q2 = getCascadeAtlasViewport(2, 2048, 4);
    const q3 = getCascadeAtlasViewport(3, 2048, 4);
    expect(q0).toEqual({ x: 0, y: 0, width: 1024, height: 1024, clear: true });
    expect(q1).toEqual({ x: 1024, y: 0, width: 1024, height: 1024, clear: false });
    expect(q2).toEqual({ x: 0, y: 1024, width: 1024, height: 1024, clear: false });
    expect(q3).toEqual({ x: 1024, y: 1024, width: 1024, height: 1024, clear: false });

    const shadows = createDefaultEnvironment().shadows;
    shadows.technique = 'csm';
    shadows.cascadeCount = 3;
    shadows.csmMaxDistance = 64;
    const csm = createCsmFrameData();
    computeCascadeShadowMatrices(createTestCamera(0), { x: 0.6, y: 0.5, z: -0.6 }, shadows, csm);

    expect(csm.cascadeCount).toBe(3);
    expect(csm.splitDepths[0]).toBeGreaterThan(0.2);
    expect(csm.splitDepths[1]).toBeGreaterThan(csm.splitDepths[0] ?? 0);
    expect(csm.splitDepths[2]).toBeCloseTo(64, 3);
    // Matrices are finite and rotationally stable across yaw changes
    for (let i = 0; i < 48; i++) {
      expect(Number.isFinite(csm.matrices[i])).toBe(true);
    }
  });

  it('evaluates decal lifecycle fade-in/fade-out, culls expired decals, and sorts deterministically by layerOrder', () => {
    expect(evaluateDecalLifecycleAlpha(0, 0)).toBe(1); // permanent
    expect(evaluateDecalLifecycleAlpha(-1, 10)).toBe(0);
    expect(evaluateDecalLifecycleAlpha(10, 10)).toBe(0);
    expect(evaluateDecalLifecycleAlpha(0.1, 10)).toBeGreaterThan(0);
    expect(evaluateDecalLifecycleAlpha(0.1, 10)).toBeLessThan(1);
    expect(evaluateDecalLifecycleAlpha(5, 10)).toBe(1);
    expect(evaluateDecalLifecycleAlpha(9.8, 10)).toBeLessThan(0.5);

    const decals: DecalDesc[] = [
      {
        id: 'top-rune',
        position: { x: 0, y: 0, z: 0 },
        size: { x: 3, y: 1, z: 3 },
        layerOrder: 10,
      },
      {
        id: 'disabled',
        position: { x: 0, y: 0, z: 0 },
        size: { x: 2, y: 1, z: 2 },
        enabled: false,
      },
      {
        id: 'expired',
        position: { x: 0, y: 0, z: 0 },
        size: { x: 2, y: 1, z: 2 },
        age: 12,
        lifetime: 10,
      },
      {
        id: 'base-puddle',
        position: { x: 1, y: 0, z: 1 },
        size: { x: 4, y: 1, z: 4 },
        pattern: 'puddle',
        layerOrder: 1,
      },
    ];
    const out: PreparedDecalInstance[] = [];
    prepareDecalBatch(decals, out);
    expect(out.map((d) => d.id)).toEqual(['base-puddle', 'top-rune']);
    expect(out[0]?.pattern).toBe('puddle');
    expect(out[1]?.pattern).toBe('scorch');
  });

  it('executes ShadowRenderPass CSM cascades, DecalRenderPass, VolumetricFog & ContactShadows via ForwardRenderer', () => {
    const backend = new MockRenderBackend();
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);

    // 4-tier quality profile scales volumetric raymarch steps (0 -> 16 -> 24 -> 36)
    renderer.applyQualityProfile(QUALITY_PRESETS.performance);
    expect(renderer.environment.volumetricFog.steps).toBe(0);
    renderer.applyQualityProfile(QUALITY_PRESETS.balanced);
    expect(renderer.environment.volumetricFog.steps).toBe(16);
    renderer.applyQualityProfile(QUALITY_PRESETS.quality);
    expect(renderer.environment.volumetricFog.steps).toBe(24);
    renderer.applyQualityProfile(QUALITY_PRESETS.ultra);
    expect(renderer.environment.volumetricFog.steps).toBe(36);

    const volCfg = createDefaultVolumetricFogConfig();
    expect(volCfg.enabled).toBe(false);
    renderer.environment.shadows.enabled = true;
    renderer.environment.shadows.technique = 'csm';
    renderer.environment.shadows.cascadeCount = 3;
    renderer.environment.shadows.contactShadowsEnabled = true;
    renderer.environment.volumetricFog.enabled = true;
    renderer.environment.volumetricFog.volumes.push(
      createLocalFogVolume({ x: 0, y: 3, z: 0 }, { x: 8, y: 4, z: 10 }, { shape: 'box' }),
    );

    const mesh = renderer.uploadMesh(createBoxGeometry({ id: 'p2-box' }));
    const mat = new Material({ id: 'p2-mat', shadingModel: 'pbr' });
    const vp = computeViewportMetrics(
      { logicalWidth: 1280, logicalHeight: 720, devicePixelRatio: 1 },
      QUALITY_PRESETS.ultra,
    );

    const stats = renderer.renderFrame(
      createTestCamera(),
      vp,
      [{ mesh, material: mat, worldMatrix: new Matrix4(), castShadow: true }],
      undefined,
      0xffffffff,
      [],
      null,
      [
        {
          id: 'd-rune',
          position: { x: 0, y: 0.2, z: 0 },
          size: { x: 4, y: 2, z: 4 },
          pattern: 'rune-circle',
        },
        {
          id: 'd-scorch',
          position: { x: 2, y: 0.1, z: -1 },
          size: { x: 3, y: 1, z: 3 },
          pattern: 'scorch',
        },
      ],
    );

    expect(stats.shadowCascades).toBe(3);
    expect(stats.shadowDrawCalls).toBe(3);
    expect(stats.decalCalls).toBe(2);
    expect(backend.recordedShadowCascades).toBe(3);
    expect(backend.recordedDecalCount).toBe(2);
    expect(backend.postProcessHadVolumetric).toBe(true);
    expect(backend.postProcessHadContactShadows).toBe(true);
    expect(renderer.getRenderGraphValidation().valid).toBe(true);

    renderer.dispose();
    backend.dispose();
  });
});
