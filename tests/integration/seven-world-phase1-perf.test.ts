import { describe, expect, it } from 'vitest';
import { bakeHdrEnvironment } from '@ure/renderer-core';
import {
  createCanyonSkyHdr,
  deserializeBakedHdrEnvironment,
  serializeBakedHdrEnvironment,
} from '../../apps/seven-world/src/render/canyon-ibl';
import { DrsController } from '../../apps/seven-world/src/render/drs-controller';
import {
  SEVEN_WORLD_QUALITY_CONFIGS,
  detectRecommendedQualityTier,
  parseSevenWorldQualitySelection,
} from '../../apps/seven-world/src/render/quality-config';
import {
  TextureBakePool,
  texJobCacheKey,
  type BakedGroundAtlasPayload,
  type BakedPbrBuffersPayload,
} from '../../apps/seven-world/src/render/tex-bake-pool';

describe('Seven World Phase 1 performance & low-end compatibility', () => {
  it('defines ultra-low direct-to-swapchain preset with disabled heavy passes', () => {
    const ulow = SEVEN_WORLD_QUALITY_CONFIGS['ultra-low'];
    expect(ulow.postProcessEnabled).toBe(false);
    expect(ulow.shadowsEnabled).toBe(false);
    expect(ulow.waterRefractionEnabled).toBe(false);
    expect(ulow.gtaoEnabled).toBe(false);
    expect(ulow.bloomEnabled).toBe(false);
    expect(ulow.fxaaEnabled).toBe(false);
    expect(ulow.rockTexSize).toBe(128);
    expect(ulow.leafTexSize).toBe(128);
    expect(ulow.pbrTexSize).toBe(128);
    expect(ulow.terrainAtlasTileSize).toBe(128);
    expect(ulow.terrainPomSteps).toBe(0);
    expect(ulow.terrainPomScale).toBe(0);
    expect(ulow.drsEnabledByDefault).toBe(true);
    expect(parseSevenWorldQualitySelection('auto')).toBe('auto');
    expect(parseSevenWorldQualitySelection('ultra-low')).toBe('ultra-low');
    expect(parseSevenWorldQualitySelection('unknown')).toBeNull();
  });

  it('classifies hardware probes deterministically for auto quality', () => {
    expect(
      detectRecommendedQualityTier({
        backendId: 'webgpu',
        gpuRendererInfo: 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device))',
      }),
    ).toBe('ultra-low');
    expect(
      detectRecommendedQualityTier({
        backendId: 'webgl2',
        gpuRendererInfo: 'Intel(R) HD Graphics 4000',
        hardwareConcurrency: 4,
      }),
    ).toBe('ultra-low');
    expect(
      detectRecommendedQualityTier({
        backendId: 'webgpu',
        gpuRendererInfo: 'Intel(R) Iris(R) Xe Graphics',
        hardwareConcurrency: 8,
        deviceMemoryGb: 8,
      }),
    ).toBe('low');
    expect(
      detectRecommendedQualityTier({
        backendId: 'webgl2',
        gpuRendererInfo: 'Mali-G57 MC2',
        isMobile: true,
        hardwareConcurrency: 8,
        deviceMemoryGb: 4,
      }),
    ).toBe('ultra-low');
    expect(
      detectRecommendedQualityTier({
        backendId: 'webgpu',
        gpuRendererInfo: 'NVIDIA GeForce RTX 4070',
        hardwareConcurrency: 16,
        deviceMemoryGb: 32,
      }),
    ).toBe('balanced');
    expect(
      detectRecommendedQualityTier({
        backendId: 'webgpu',
        gpuRendererInfo: 'Apple M3 Pro',
        hardwareConcurrency: 12,
      }),
    ).toBe('balanced');
    expect(
      detectRecommendedQualityTier({
        backendId: 'webgl2',
        gpuRendererInfo: '',
        hardwareConcurrency: 2,
      }),
    ).toBe('ultra-low');
    expect(
      detectRecommendedQualityTier({
        backendId: 'webgl2',
        gpuRendererInfo: '',
        hardwareConcurrency: 4,
      }),
    ).toBe('low');
  });

  it('applies DRS downscale/upscale hysteresis, ignores stalls, and clamps floor', () => {
    const drs = new DrsController({
      scales: [1.0, 0.85, 0.72],
      windowSize: 30,
      minSamples: 10,
      downscaleThresholdMs: 20,
      upscaleThresholdMs: 13,
      downscaleHoldSec: 2.0,
      upscaleHoldSec: 6.0,
      enabled: true,
    });

    expect(drs.getScale()).toBe(1.0);
    // Ignore huge tab-switch stalls (> 250ms).
    for (let i = 0; i < 40; i++) {
      expect(drs.recordFrame(600, 0.6)).toBe(false);
    }
    expect(drs.getScale()).toBe(1.0);

    // Sustained > 20ms frames step down 1.0 -> 0.85 after 2s hold.
    let changed = false;
    for (let i = 0; i < 120; i++) {
      if (drs.recordFrame(24, 0.025)) {
        changed = true;
        break;
      }
    }
    expect(changed).toBe(true);
    expect(drs.getScale()).toBe(0.85);

    // Sustained heavy frames step down 0.85 -> 0.72 and clamp at floor.
    let changedAgain = false;
    for (let i = 0; i < 120; i++) {
      if (drs.recordFrame(26, 0.026)) {
        changedAgain = true;
        break;
      }
    }
    expect(changedAgain).toBe(true);
    expect(drs.getScale()).toBe(0.72);
    for (let i = 0; i < 200; i++) {
      expect(drs.recordFrame(30, 0.03)).toBe(false);
    }
    expect(drs.getScale()).toBe(0.72);

    // Fast frames (< 13ms) hold for 6s before stepping back up 0.72 -> 0.85.
    let upscaled = false;
    for (let i = 0; i < 800; i++) {
      if (drs.recordFrame(8, 0.01)) {
        upscaled = true;
        break;
      }
    }
    expect(upscaled).toBe(true);
    expect(drs.getScale()).toBe(0.85);

    // Disabling restores 1.0 and reports change.
    expect(drs.setEnabled(false)).toBe(true);
    expect(drs.getScale()).toBe(1.0);
    drs.reset();
    expect(drs.getP90Ms()).toBe(0);
  });

  it('round-trips serialized Canyon IBL cubemap mips, BRDF LUT, and SH bit-exactly', () => {
    const baked = bakeHdrEnvironment(createCanyonSkyHdr(16, 8), {
      id: 'sw.canyon.test',
      cubemapSize: 8,
      mipLevels: 3,
      prefilterSamples: 8,
      brdfLutSize: 8,
      brdfLutSamples: 8,
    });
    const serialized = serializeBakedHdrEnvironment(baked);
    const restored = deserializeBakedHdrEnvironment(serialized);
    expect(restored).not.toBeNull();
    if (!restored) return;
    expect(restored.id).toBe(baked.id);
    expect(restored.prefilteredCubemap.size).toBe(baked.prefilteredCubemap.size);
    expect(restored.prefilteredCubemap.mips.length).toBe(baked.prefilteredCubemap.mips.length);
    for (let m = 0; m < baked.prefilteredCubemap.mips.length; m++) {
      const a = baked.prefilteredCubemap.mips[m];
      const b = restored.prefilteredCubemap.mips[m];
      expect(a).toBeDefined();
      expect(b).toBeDefined();
      if (!a || !b) continue;
      expect(b.size).toBe(a.size);
      for (let f = 0; f < 6; f++) {
        const faceA = a.faces[f];
        const faceB = b.faces[f];
        expect(faceA).toBeDefined();
        expect(faceB).toBeDefined();
        if (!faceA || !faceB) continue;
        expect(Array.from(faceB)).toEqual(Array.from(faceA));
      }
    }
    expect(Array.from(restored.brdfLut.data as Uint16Array)).toEqual(
      Array.from(baked.brdfLut.data as Uint16Array),
    );
    expect(Array.from(restored.irradianceSh)).toEqual(Array.from(baked.irradianceSh));
    expect(deserializeBakedHdrEnvironment({ bad: true })).toBeNull();
  });

  it('deduplicates and executes all 5 texture bake kinds on Node fallback', async () => {
    const pool = new TextureBakePool(null, false);
    const jobs = [
      { kind: 'ground-atlas' as const, size: 16 },
      { kind: 'cliff' as const, style: 'canyon-slate' as const, size: 16 },
      { kind: 'cliff' as const, style: 'canyon-slate' as const, size: 16 },
      { kind: 'leaf' as const, style: 'olive-shrub' as const, size: 16 },
      { kind: 'dire-leaf' as const, style: 'dire-crimson-canopy' as const, size: 16 },
      { kind: 'core-pbr' as const, preset: 'weathered-wood' as const, size: 16 },
    ];
    const out = await pool.bakeAll(jobs);
    pool.dispose();

    expect(out.cacheHits).toBe(0);
    expect(out.cacheMisses).toBe(5);
    expect(out.workersUsed).toBe(0);

    const atlas = out.results.get(
      texJobCacheKey({ kind: 'ground-atlas', size: 16 }),
    ) as BakedGroundAtlasPayload;
    expect(atlas.width).toBe(64);
    expect(atlas.height).toBe(32);
    expect(atlas.albedoData.byteLength).toBe(64 * 32 * 4);
    expect(atlas.nhData.byteLength).toBe(64 * 32 * 4);

    const cliff = out.results.get(
      texJobCacheKey({ kind: 'cliff', style: 'canyon-slate', size: 16 }),
    ) as BakedPbrBuffersPayload;
    expect(cliff.albedoData.byteLength).toBe(16 * 16 * 4);
    expect(cliff.normalData.byteLength).toBe(16 * 16 * 4);
    expect(cliff.mrData.byteLength).toBe(16 * 16 * 4);

    const leaf = out.results.get(
      texJobCacheKey({ kind: 'leaf', style: 'olive-shrub', size: 16 }),
    ) as BakedPbrBuffersPayload;
    expect(leaf.size).toBe(16);

    const dire = out.results.get(
      texJobCacheKey({ kind: 'dire-leaf', style: 'dire-crimson-canopy', size: 16 }),
    ) as BakedPbrBuffersPayload;
    expect(dire.size).toBe(16);

    const core = out.results.get(
      texJobCacheKey({ kind: 'core-pbr', preset: 'weathered-wood', size: 16 }),
    ) as BakedPbrBuffersPayload;
    expect(core.size).toBe(16);
  });
});
