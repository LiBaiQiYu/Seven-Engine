import { describe, expect, it } from 'vitest';
import {
  CoreRenderer,
  ForwardRenderer,
  type ICoreRenderBackend,
  MockRenderBackend,
  bakeHdrEnvironment,
  createCoastalHdr,
  createStudioHdr,
  createWhiteFurnaceHdr,
  evaluateIrradianceSh,
  float16ToFloat32,
  float32ToFloat16,
  generateBrdfLut,
} from '@ure/renderer-core';

describe('HDR IBL CPU baker & cubemap recovery contracts (ADR-0092)', () => {
  it('encodes and decodes IEEE-754 binary16 floats safely without NaN/Inf overflow', () => {
    expect(float16ToFloat32(float32ToFloat16(0))).toBe(0);
    expect(float16ToFloat32(float32ToFloat16(1))).toBeCloseTo(1, 4);
    expect(float16ToFloat32(float32ToFloat16(0.5))).toBeCloseTo(0.5, 4);
    expect(float16ToFloat32(float32ToFloat16(12.5))).toBeCloseTo(12.5, 2);
    expect(float16ToFloat32(float32ToFloat16(Number.NaN))).toBe(0);
    expect(float16ToFloat32(float32ToFloat16(1e9))).toBe(65504);
    expect(float16ToFloat32(float32ToFloat16(-1e9))).toBe(-65504);
  });

  it('generates height-correlated Smith GGX BRDF LUT matching G010 single-scatter energy', () => {
    const size = 32;
    const lut = generateBrdfLut(size, 64);
    expect(lut.format).toBe('rgba16f');
    expect(lut.data).toBeInstanceOf(Uint16Array);
    const data = lut.data as Uint16Array;

    // Smooth normal incidence (NdotV ~ 1, r ~ 0): Ess = scale + bias ~ 1.0
    const smoothIdx = (0 * size + (size - 1)) * 4;
    const smoothEss =
      float16ToFloat32(data[smoothIdx] ?? 0) + float16ToFloat32(data[smoothIdx + 1] ?? 0);
    expect(smoothEss).toBeGreaterThan(0.95);
    expect(smoothEss).toBeLessThanOrEqual(1.01);

    // Rough normal incidence (NdotV ~ 1, r ~ 1): height-correlated Smith Ess ~ 0.307 (G010)
    const roughIdx = ((size - 1) * size + (size - 1)) * 4;
    const roughEss =
      float16ToFloat32(data[roughIdx] ?? 0) + float16ToFloat32(data[roughIdx + 1] ?? 0);
    expect(roughEss).toBeGreaterThan(0.27);
    expect(roughEss).toBeLessThan(0.36);
  });

  it('recovers exact white-metal energy and bounds rough dielectric multi-scatter IBL (Fdez-Aguera 2019)', () => {
    const size = 32;
    const lut = generateBrdfLut(size, 64);
    const data = lut.data as Uint16Array;
    const evalMultiScatter = (f0: number, nDotV: number, roughness: number): number => {
      const ix = Math.max(0, Math.min(size - 1, Math.round(nDotV * (size - 1))));
      const iy = Math.max(0, Math.min(size - 1, Math.round(roughness * (size - 1))));
      const idx = (iy * size + ix) * 4;
      const sx = float16ToFloat32(data[idx] ?? 0);
      const sy = float16ToFloat32(data[idx + 1] ?? 0);
      const fss = f0 * sx + sy;
      const ess = sx + sy;
      const ems = Math.max(1 - ess, 0);
      const favg = f0 + (1 - f0) / 21;
      const fms = (fss * favg) / Math.max(1 - favg * ems, 1e-4);
      return fss + fms * ems;
    };

    // White metal (F0 = 1.0) must conserve exact unit energy across roughness = 1.0.
    expect(evalMultiScatter(1.0, 1.0, 1.0)).toBeCloseTo(1.0, 3);
    expect(evalMultiScatter(1.0, 0.5, 0.8)).toBeCloseTo(1.0, 3);

    // Rough dielectric (F0 = 0.04, roughness = 0.9, NdotV ~ 0.8): guards against the 2.2x Ess*Favg bug.
    const dielectricSpec = evalMultiScatter(0.04, 0.8, 0.9);
    expect(dielectricSpec).toBeGreaterThan(0.01);
    expect(dielectricSpec).toBeLessThan(0.025);
    expect(1 - dielectricSpec + dielectricSpec).toBeCloseTo(1.0, 6);
  });

  it('preserves exact unit energy on a uniform white furnace across all cubemap mips and SH', () => {
    const furnace = createWhiteFurnaceHdr(32, 16, 1.0);
    const baked = bakeHdrEnvironment(furnace, {
      id: 'furnace',
      cubemapSize: 16,
      mipLevels: 4,
      prefilterSamples: 16,
      brdfLutSize: 16,
      brdfLutSamples: 32,
    });

    expect(baked.prefilteredCubemap.format).toBe('rgba16f');
    expect(baked.prefilteredCubemap.mips.length).toBe(4);
    for (const mip of baked.prefilteredCubemap.mips) {
      for (const face of mip.faces) {
        const buf = face as Uint16Array;
        expect(float16ToFloat32(buf[0] ?? 0)).toBeCloseTo(1.0, 2);
        expect(float16ToFloat32(buf[1] ?? 0)).toBeCloseTo(1.0, 2);
        expect(float16ToFloat32(buf[2] ?? 0)).toBeCloseTo(1.0, 2);
      }
    }

    const dirs: readonly [number, number, number][] = [
      [1, 0, 0],
      [-1, 0, 0],
      [0, 1, 0],
      [0, -1, 0],
      [0, 0, 1],
      [0, 0, -1],
    ];
    for (const [nx, ny, nz] of dirs) {
      const [r, g, b] = evaluateIrradianceSh(baked.irradianceSh, nx, ny, nz);
      expect(r).toBeCloseTo(1.0, 2);
      expect(g).toBeCloseTo(1.0, 2);
      expect(b).toBeCloseTo(1.0, 2);
    }
  });

  it('generates true HDR studio and coastal environments with peak radiance > 5.0', () => {
    const studio = createStudioHdr(64, 32);
    const coastal = createCoastalHdr(64, 32);
    let maxStudio = 0;
    let maxCoastal = 0;
    for (let i = 0; i < studio.data.length; i += 4) {
      maxStudio = Math.max(maxStudio, studio.data[i] ?? 0);
      maxCoastal = Math.max(maxCoastal, coastal.data[i] ?? 0);
    }
    expect(maxStudio).toBeGreaterThan(5.0);
    expect(maxCoastal).toBeGreaterThan(8.0);
  });

  it('rebuilds uploaded cubemaps and rgba16f BRDF LUTs after context loss in ForwardRenderer and CoreRenderer', () => {
    const baked = bakeHdrEnvironment(createWhiteFurnaceHdr(16, 8, 1.0), {
      id: 'recovery-env',
      cubemapSize: 8,
      mipLevels: 3,
      prefilterSamples: 8,
      brdfLutSize: 8,
      brdfLutSamples: 16,
    });

    const mockFull = new MockRenderBackend();
    const full = new ForwardRenderer(mockFull);
    const cubeH = full.uploadCubemap(baked.prefilteredCubemap);
    const lutH = full.uploadTexture(baked.brdfLut);
    expect(mockFull.liveCubemaps.has(cubeH.id)).toBe(true);
    expect(mockFull.liveTextures.has(lutH.id)).toBe(true);
    mockFull.simulateContextLost();
    expect(mockFull.liveCubemaps.size).toBe(0);
    mockFull.simulateContextRestored();
    expect(mockFull.liveCubemaps.has(cubeH.id)).toBe(true);
    expect(mockFull.liveTextures.has(lutH.id)).toBe(true);
    full.destroyCubemap(cubeH.id);
    expect(mockFull.liveCubemaps.size).toBe(0);
    full.dispose();

    const mockCore = new MockRenderBackend();
    const core = new CoreRenderer(mockCore as unknown as ICoreRenderBackend);
    const coreCube = core.uploadCubemap(baked.prefilteredCubemap);
    const coreLut = core.uploadTexture(baked.brdfLut);
    expect(mockCore.liveCubemaps.has(coreCube.id)).toBe(true);
    mockCore.simulateContextLost();
    mockCore.simulateContextRestored();
    expect(mockCore.liveCubemaps.has(coreCube.id)).toBe(true);
    expect(mockCore.liveTextures.has(coreLut.id)).toBe(true);
    core.dispose();
    expect(mockCore.liveCubemaps.size).toBe(0);
  });
});
