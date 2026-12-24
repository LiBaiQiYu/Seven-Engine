import { describe, expect, it } from 'vitest';
import { CapabilityRegistry } from '@ure/core';
import {
  CoreRenderer,
  ForwardRenderer,
  bakeHdrEnvironment,
  createWhiteFurnaceHdr,
} from '@ure/renderer-core';
import { WebGPUBackend, WebGPUCoreBackend } from '@ure/renderer-webgpu';
import { WGSL_CORE_PBR_SHADER } from '../src/wgsl-core';
import { WGSL_FEATHER_FRAGMENT } from '../src/wgsl-feather-fragment';
import { WGSL_PBR_SHADER } from '../src/wgsl-pbr';
import { createMockWebGpuDevice } from './mock-device';

describe('WebGPU rgba16float cubemap & IBL lifecycle (ADR-0092)', () => {
  it('uploads, rebuilds on device restore, and cleanly destroys cubemaps and rgba16f BRDF LUTs in both profiles', () => {
    const baked = bakeHdrEnvironment(createWhiteFurnaceHdr(16, 8, 1.0), {
      id: 'wgpu-test-env',
      cubemapSize: 8,
      mipLevels: 3,
      prefilterSamples: 8,
      brdfLutSize: 8,
      brdfLutSamples: 16,
    });

    // Core profile
    const coreMock1 = createMockWebGpuDevice();
    const coreBackend = new WebGPUCoreBackend({
      device: coreMock1.device,
      context: coreMock1.context,
    });
    coreBackend.initialize(new CapabilityRegistry());
    const core = new CoreRenderer(coreBackend);
    const coreCube = core.uploadCubemap(baked.prefilteredCubemap);
    const coreLut = core.uploadTexture(baked.brdfLut);
    expect(coreCube.mipLevels).toBe(3);
    expect(coreLut.width).toBe(8);

    coreBackend.simulateDeviceLost();
    const coreMock2 = createMockWebGpuDevice();
    coreBackend.restoreWithDevice(coreMock2.device);
    expect(core.getCubemapHandle(coreCube.id)?.mipLevels).toBe(3);
    expect(core.getTextureHandle(coreLut.id)?.width).toBe(8);
    core.dispose();
    coreBackend.dispose();
    expect(coreMock2.spy.liveBuffers.size + coreMock2.spy.liveTextures.size).toBe(0);

    // Full profile
    const fullMock1 = createMockWebGpuDevice();
    const fullBackend = new WebGPUBackend({
      device: fullMock1.device,
      context: fullMock1.context,
    });
    fullBackend.initialize(new CapabilityRegistry());
    const full = new ForwardRenderer(fullBackend);
    const fullCube = full.uploadCubemap(baked.prefilteredCubemap);
    const fullLut = full.uploadTexture(baked.brdfLut);
    expect(fullCube.mipLevels).toBe(3);
    expect(fullLut.width).toBe(8);
    full.dispose();
    fullBackend.dispose();
    expect(fullMock1.spy.liveBuffers.size + fullMock1.spy.liveTextures.size).toBe(0);
  });

  it('uses Fdez-Aguera Fss*Favg multi-scatter against irradiance and specular dominant direction in all WGSL shaders', () => {
    const shaders = [
      ['pbr', WGSL_PBR_SHADER],
      ['core', WGSL_CORE_PBR_SHADER],
      ['feather', WGSL_FEATHER_FRAGMENT],
    ] as const;
    for (const [name, src] of shaders) {
      expect(src, `${name} must not use Ess*Favg`).not.toMatch(/ess\s*\*\s*favg/i);
      expect(src, `${name} must use Fss*Favg`).toMatch(/fss\s*\*\s*favg/i);
      expect(src, `${name} must apply multiIrr * fmsEms`).toMatch(/multiIrr\s*\*\s*fmsEms/i);
      expect(src, `${name} must use specularDominantDir`).toContain('specularDominantDir(');
    }
  });
});
