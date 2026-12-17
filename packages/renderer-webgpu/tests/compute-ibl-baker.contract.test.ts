import { createStudioHdr } from '@ure/renderer-core';
import { describe, expect, it } from 'vitest';
import {
  WGSL_COMPUTE_BRDF_LUT,
  WGSL_COMPUTE_IBL_PREFILTER,
  bakeHdrEnvironmentAuto,
  supportsWebGpuComputeBake,
} from '../src/compute-ibl-baker';
import type { GpuDeviceLike } from '../src/gpu-types';

describe('WebGPU Compute IBL Baker contract (P9 / ADR-0094)', () => {
  it('exposes valid @compute WGSL shaders for GGX prefilter and BRDF LUT', () => {
    expect(WGSL_COMPUTE_IBL_PREFILTER).toContain('@compute @workgroup_size(8, 8, 1)');
    expect(WGSL_COMPUTE_IBL_PREFILTER).toContain('fn cs_prefilter');
    expect(WGSL_COMPUTE_BRDF_LUT).toContain('@compute @workgroup_size(8, 8, 1)');
    expect(WGSL_COMPUTE_BRDF_LUT).toContain('fn cs_brdf_lut');
  });

  it('cleanly gates WebGPU compute when device is absent (WebGL2/CPU) and selects CPU LKG', async () => {
    expect(supportsWebGpuComputeBake(null)).toBe(false);
    const studio = createStudioHdr(32, 16);
    const res = await bakeHdrEnvironmentAuto(studio, {
      id: 'test-gl2',
      cubemapSize: 16,
      mipLevels: 3,
      prefilterSamples: 8,
      brdfLutSize: 16,
      brdfLutSamples: 8,
      device: null,
      deviceName: 'WebGL2-Mock',
    });
    expect(res.backendUsed).toBe('cpu-lkg');
    expect(res.ledger.selectedId).toBe('cpu-ibl-baker-v1');
    expect(res.ledger.rolledBack).toBe(false);
    expect(res.ledger.evaluations.find((e) => e.candidateId === 'webgpu-compute-ibl-v1')?.status).toBe(
      'rejected-capability',
    );
    expect(res.baked.prefilteredCubemap.mips).toHaveLength(3);
  });

  it('automatically rolls back to CPU LKG when WebGPU compute fails at runtime', async () => {
    const failingDevice = {
      createShaderModule: () => {
        throw new Error('simulated GPU compute compilation error');
      },
      createComputePipelineAsync: async () => ({ getBindGroupLayout: () => ({}) }),
      createCommandEncoder: () => ({ finish: () => ({}) }),
    } as unknown as GpuDeviceLike;

    expect(supportsWebGpuComputeBake(failingDevice)).toBe(true);
    const studio = createStudioHdr(32, 16);
    const res = await bakeHdrEnvironmentAuto(studio, {
      id: 'test-rollback',
      cubemapSize: 16,
      mipLevels: 3,
      prefilterSamples: 8,
      brdfLutSize: 16,
      brdfLutSamples: 8,
      device: failingDevice,
      deviceName: 'Mock-Failing-WebGPU',
    });
    expect(res.backendUsed).toBe('cpu-lkg');
    expect(res.ledger.selectedId).toBe('cpu-ibl-baker-v1');
    expect(res.ledger.rolledBack).toBe(true);
    expect(res.ledger.rolledBackFrom).toEqual(['webgpu-compute-ibl-v1']);
  });
});
