import { describe, expect, it } from 'vitest';
import { QUALITY_PRESETS, computeViewportMetrics } from '@ure/core';
import { createBoxGeometry } from '@ure/geometry';
import { Frustum, Matrix4, Vector3, degToRad } from '@ure/math';
import {
  ForwardRenderer,
  Material,
  MockRenderBackend,
  type ProceduralMaterialPreset,
  type RenderCameraView,
  createDefaultGtaoConfig,
  createProceduralPbrTextures,
  createStylizedMaterialParams,
  createTerrainAtlasTextures,
  createTerrainSplatParams,
} from '@ure/renderer-core';

function createCameraView(): RenderCameraView {
  const pos = new Vector3(0, 6, 10);
  const view = new Matrix4().lookAt(pos, Vector3.ZERO, Vector3.UP);
  const proj = new Matrix4().perspective(degToRad(50), 16 / 9, 0.2, 80, 'minus-one-to-one');
  const vp = new Matrix4().multiplyMatrices(proj, view);
  return {
    viewMatrix: view,
    projectionMatrix: proj,
    viewProjectionMatrix: vp,
    frustum: new Frustum().setFromViewProjection(vp),
    worldPosition: pos,
    near: 0.2,
    far: 80,
  };
}

describe('Phase 7 Integration: Procedural PBR Kit, 4-Layer Terrain Atlases, Stylized Shading & GTAO (ADR-0025)', () => {
  const presets: readonly ProceduralMaterialPreset[] = [
    'moss-grass',
    'packed-dirt',
    'stone-flagstone',
    'cliff-rock',
    'weathered-wood',
    'forged-metal',
    'oxidized-bronze',
    'temple-marble',
  ];

  it('generates deterministic, non-trivial, seamless periodic PBR texture packs for all 8 presets', () => {
    for (const preset of presets) {
      const set = createProceduralPbrTextures(`p7:${preset}`, preset, 64);
      expect(set.albedo.width).toBe(64);
      expect(set.albedo.height).toBe(64);
      expect(set.albedo.data?.length).toBe(64 * 64 * 4);
      expect(set.normal.data?.length).toBe(64 * 64 * 4);
      expect(set.metallicRoughness.data?.length).toBe(64 * 64 * 4);
      expect(set.height.data?.length).toBe(64 * 64 * 4);

      // Verify non-flat relief height variation and valid tangent-space normal Z > 0.5
      let minH = 255;
      let maxH = 0;
      const hData = set.height.data as Uint8Array;
      const nData = set.normal.data as Uint8Array;
      for (let i = 0; i < hData.length; i += 4) {
        const h = hData[i] ?? 0;
        if (h < minH) minH = h;
        if (h > maxH) maxH = h;
        expect(nData[i + 2] ?? 0).toBeGreaterThan(127);
      }
      expect(maxH - minH).toBeGreaterThan(20);

      // Verify seamless wrap continuity across u=0 / u=1 border (average row delta stays bounded)
      let borderDiffSum = 0;
      for (let y = 0; y < 64; y++) {
        const leftIdx = (y * 64 + 0) * 4;
        const rightIdx = (y * 64 + 63) * 4;
        borderDiffSum += Math.abs((hData[leftIdx] ?? 0) - (hData[rightIdx] ?? 0));
      }
      expect(borderDiffSum / 64).toBeLessThan(24);
    }
  });

  it('packs 4 terrain layers into 2×2 tileable Albedo and Normal+Roughness+Height atlases', () => {
    const atlases = createTerrainAtlasTextures(
      'p7:moba',
      ['moss-grass', 'packed-dirt', 'stone-flagstone', 'cliff-rock'],
      64,
    );
    expect(atlases.albedoAtlas.width).toBe(128);
    expect(atlases.albedoAtlas.height).toBe(128);
    expect(atlases.normalHeightAtlas.width).toBe(128);
    expect(atlases.normalHeightAtlas.height).toBe(128);
    expect(atlases.albedoAtlas.wrapS).toBe('clamp-to-edge');

    const nh = atlases.normalHeightAtlas.data as Uint8Array;
    // Check each quadrant contains distinct non-degenerate height & roughness data
    for (let q = 0; q < 4; q++) {
      const qx = (q & 1) * 64;
      const qy = (q >> 1) * 64;
      let minH = 255;
      let maxH = 0;
      for (let y = 0; y < 64; y++) {
        for (let x = 0; x < 64; x++) {
          const idx = ((qy + y) * 128 + (qx + x)) * 4;
          const rough = nh[idx + 2] ?? 0;
          const h = nh[idx + 3] ?? 0;
          expect(rough).toBeGreaterThan(10);
          if (h < minH) minH = h;
          if (h > maxH) maxH = h;
        }
      }
      expect(maxH - minH).toBeGreaterThan(20);
    }
  });

  it('activates MRT and propagates GTAO through ForwardRenderer even when Volumetric Fog and SSR are off', () => {
    const backend = new MockRenderBackend();
    const renderer = new ForwardRenderer(backend);
    const mesh = renderer.uploadMesh(createBoxGeometry({ id: 'p7:box' }));
    const tex = renderer.createCheckerTexture('p7:w', 16, 4);

    const terrainMat = new Material({
      id: 'p7:terrain',
      terrainSplat: createTerrainSplatParams({
        weightMap: tex,
        albedoAtlas: tex,
        normalHeightAtlas: tex,
      }),
    });
    expect(terrainMat.isTerrainSplat).toBe(true);

    const unitMat = new Material({
      id: 'p7:unit',
      stylized: createStylizedMaterialParams({
        gradientStrength: 0.6,
        rimIntensity: 0.8,
        highlightIntensity: 1.5,
        triplanarScale: 0.5,
        clearcoat: 0.4,
      }),
    });
    expect(unitMat.stylized?.rimIntensity).toBeCloseTo(0.8);
    expect(unitMat.stylized?.clearcoat).toBeCloseTo(0.4);

    renderer.environment.gtao.enabled = true;
    renderer.environment.volumetricFog.enabled = false;
    renderer.environment.ssr.enabled = false;
    renderer.environment.shadows.contactShadowsEnabled = false;

    const vp = computeViewportMetrics(
      { logicalWidth: 800, logicalHeight: 600, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );
    const stats = renderer.renderFrame(createCameraView(), vp, [
      { mesh, material: terrainMat, worldMatrix: new Matrix4() },
      { mesh, material: unitMat, worldMatrix: new Matrix4() },
    ]);

    expect(stats.opaqueCalls).toBe(2);
    expect(backend.postProcessHadGtao).toBe(true);
    expect(backend.postProcessHadVolumetric).toBe(false);
    expect(backend.postProcessHadSsr).toBe(false);
    expect(createDefaultGtaoConfig().multiBounce).toBe(true);

    renderer.dispose();
    backend.dispose();
  });
});
