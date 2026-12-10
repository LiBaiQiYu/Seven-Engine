import { describe, expect, it } from 'vitest';
import { CapabilityRegistry, QUALITY_PRESETS, computeViewportMetrics } from '@ure/core';
import { createBoxGeometry } from '@ure/geometry';
import { Frustum, Matrix4, Vector3, degToRad } from '@ure/math';
import {
  ForwardRenderer,
  Material,
  MockRenderBackend,
  type RenderCameraView,
  applyProjectionJitter,
  bakeIrradianceVolume,
  computeHaltonJitter,
  createIrradianceVolume,
  halton,
  sampleIrradianceVolume,
} from '@ure/renderer-core';

function createCamera(): RenderCameraView {
  const eye = new Vector3(0, 2.5, 10);
  const view = new Matrix4().lookAt(eye, new Vector3(0, 2, 0), Vector3.UP);
  const proj = new Matrix4().perspective(degToRad(48), 16 / 9, 0.2, 80, 'minus-one-to-one');
  const vp = new Matrix4().multiplyMatrices(proj, view);
  return {
    viewMatrix: view,
    projectionMatrix: proj,
    viewProjectionMatrix: vp,
    frustum: new Frustum().setFromViewProjection(vp),
    worldPosition: eye,
    near: 0.2,
    far: 80,
  };
}

describe('@ure/renderer-core Phase 3 (TAA Halton Jitter, L2 SH Light Probes GI & Cinematic PostFX)', () => {
  it('computes deterministic Halton (2, 3) sub-pixel jitter and shifts perspective & ortho projections cleanly', () => {
    expect(halton(1, 2)).toBeCloseTo(0.5, 5);
    expect(halton(2, 2)).toBeCloseTo(0.25, 5);
    expect(halton(3, 2)).toBeCloseTo(0.75, 5);
    expect(halton(1, 3)).toBeCloseTo(1 / 3, 5);

    const j0 = { pixelX: 0, pixelY: 0, ndcX: 0, ndcY: 0 };
    const j1 = { pixelX: 0, pixelY: 0, ndcX: 0, ndcY: 0 };
    computeHaltonJitter(0, 1280, 720, 16, 1.0, j0);
    computeHaltonJitter(1, 1280, 720, 16, 1.0, j1);
    expect(Math.abs(j0.pixelX)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(j1.pixelY)).toBeLessThanOrEqual(0.5);
    expect(j0.ndcX).not.toBe(j1.ndcX);

    const persp = new Matrix4().perspective(degToRad(50), 16 / 9, 0.1, 100);
    const jPersp = applyProjectionJitter(persp, 0.001, -0.002, new Matrix4());
    expect(jPersp.elements[8]).toBeCloseTo((persp.elements[8] ?? 0) - 0.001, 6);
    expect(jPersp.elements[9]).toBeCloseTo((persp.elements[9] ?? 0) + 0.002, 6);

    const ortho = new Matrix4().orthographic(-10, 10, -10, 10, 0.1, 100);
    const jOrtho = applyProjectionJitter(ortho, 0.001, -0.002, new Matrix4());
    expect(jOrtho.elements[12]).toBeCloseTo((ortho.elements[12] ?? 0) + 0.001, 6);
    expect(jOrtho.elements[13]).toBeCloseTo((ortho.elements[13] ?? 0) - 0.002, 6);
  });

  it('bakes 3D IrradianceVolume with red/emerald color bleeding and indoor roof sky occlusion', () => {
    const vol = createIrradianceVolume({
      id: 'cornell-unit',
      boundsMin: { x: -6, y: 0.5, z: -6 },
      boundsMax: { x: 6, y: 5.5, z: 6 },
      gridX: 5,
      gridY: 3,
      gridZ: 5,
    });
    expect(vol.atlasWidth).toBe(20);
    expect(vol.atlasHeight).toBe(15);
    expect(vol.version).toBe(0);

    bakeIrradianceVolume(vol, {
      sunDirection: { x: 0.2, y: 0.9, z: 0.3 },
      sunColor: { r: 1, g: 0.96, b: 0.9, a: 1 },
      sunIntensity: 2.5,
      skyColor: { r: 0.5, g: 0.6, b: 0.8, a: 1 },
      groundColor: { r: 0.15, g: 0.15, b: 0.15, a: 1 },
      ambientIntensity: 0.35,
      bounceSurfaces: [
        {
          position: { x: -6.5, y: 2.5, z: 0 },
          normal: { x: 1, y: 0, z: 0 },
          albedo: { r: 0.95, g: 0.08, b: 0.06, a: 1 },
          radius: 9.0,
          strength: 2.2,
          sunCoupled: false,
        },
        {
          position: { x: 6.5, y: 2.5, z: 0 },
          normal: { x: -1, y: 0, z: 0 },
          albedo: { r: 0.05, g: 0.92, b: 0.65, a: 1 },
          radius: 9.0,
          strength: 2.2,
          sunCoupled: false,
        },
      ],
      occluderBoxes: [
        { min: { x: -7, y: 6.0, z: -7 }, max: { x: 7, y: 6.6, z: 7 }, skyOcclusion: 0.9 },
      ],
    });
    expect(vol.version).toBe(1);

    // Sample near left crimson wall facing -X (toward red wall): strong red bounce!
    const leftSample = sampleIrradianceVolume(
      vol,
      { x: -4.2, y: 2.5, z: 0 },
      { x: -1, y: 0, z: 0 },
      { r: 0, g: 0, b: 0, skyVisibility: 1 },
    );
    expect(leftSample.r).toBeGreaterThan(leftSample.g * 2.0);
    expect(leftSample.skyVisibility).toBeLessThan(0.4); // Roof occluded sky!

    // Sample near right emerald wall facing +X (toward green wall): strong green bounce!
    const rightSample = sampleIrradianceVolume(
      vol,
      { x: 4.2, y: 2.5, z: 0 },
      { x: 1, y: 0, z: 0 },
      { r: 0, g: 0, b: 0, skyVisibility: 1 },
    );
    expect(rightSample.g).toBeGreaterThan(rightSample.r * 2.0);
  });

  it('activates TAA, GI, Bokeh DOF, and respects QualityProfile performance fallback in ForwardRenderer', () => {
    const backend = new MockRenderBackend();
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);

    const vol = createIrradianceVolume({
      boundsMin: { x: -5, y: 0, z: -5 },
      boundsMax: { x: 5, y: 4, z: 5 },
      gridX: 3,
      gridY: 2,
      gridZ: 3,
    });
    renderer.environment.gi.enabled = true;
    renderer.environment.gi.volume = vol;
    renderer.environment.taa.enabled = true;
    renderer.environment.postProcess.dofEnabled = true;
    renderer.environment.postProcess.chromaticAberration = 0.2;

    const mesh = renderer.uploadMesh(createBoxGeometry({ id: 'p3-cube' }));
    const mat = new Material({ id: 'p3-mat', shadingModel: 'pbr' });
    const vp = computeViewportMetrics(
      { logicalWidth: 1280, logicalHeight: 720, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );

    const stats = renderer.renderFrame(createCamera(), vp, [
      { mesh, material: mat, worldMatrix: new Matrix4() },
    ]);
    expect(stats.taaActive).toBe(true);
    expect(stats.giActive).toBe(true);
    expect(backend.postProcessHadTaa).toBe(true);
    expect(backend.postProcessHadDof).toBe(true);

    // Performance tier automatically disables TAA while keeping cheap probe GI available
    renderer.applyQualityProfile(QUALITY_PRESETS.performance);
    expect(renderer.environment.taa.enabled).toBe(false);
    expect(renderer.environment.gi.enabled).toBe(true);

    renderer.dispose();
    backend.dispose();
  });
});
