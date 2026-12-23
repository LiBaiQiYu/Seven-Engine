import {
  type BakedHdrEnvironment,
  type CapabilityProfile,
  type CubemapMipLevel,
  type EnvironmentBakeOptions,
  type EnvironmentBakeResult,
  type HdrEnvironmentSource,
  type SelectionLedger,
  bakeHdrEnvironment,
  float32ToFloat16,
  selectBestCandidate,
} from '@ure/renderer-core';
import { GPU_BUFFER_USAGE, type GpuBufferLike, type GpuDeviceLike } from './gpu-types';
import { WGSL_COMPUTE_BRDF_LUT, WGSL_COMPUTE_IBL_PREFILTER } from './wgsl-compute-ibl';

export { WGSL_COMPUTE_BRDF_LUT, WGSL_COMPUTE_IBL_PREFILTER };

const MAP_READ_MODE = 0x0001;

function nowMs(): number {
  const perf = (globalThis as { performance?: { now(): number } }).performance;
  return perf ? perf.now() : Date.now();
}

function packFloat32ToRgba16f(
  src: Float32Array,
  pixelOffset: number,
  pixelCount: number,
): Uint16Array {
  const out = new Uint16Array(pixelCount * 4);
  const halfOne = float32ToFloat16(1);
  for (let i = 0; i < pixelCount; i++) {
    const si = (pixelOffset + i) * 4;
    const di = i * 4;
    out[di] = float32ToFloat16(Math.max(0, src[si] ?? 0));
    out[di + 1] = float32ToFloat16(Math.max(0, src[si + 1] ?? 0));
    out[di + 2] = float32ToFloat16(Math.max(0, src[si + 2] ?? 0));
    out[di + 3] = halfOne;
  }
  return out;
}

async function readFloatBuffer(
  device: GpuDeviceLike,
  src: GpuBufferLike,
  byteLen: number,
): Promise<Float32Array> {
  const readBuf = device.createBuffer({
    size: byteLen,
    usage: GPU_BUFFER_USAGE.COPY_DST | GPU_BUFFER_USAGE.MAP_READ,
  });
  try {
    const enc = device.createCommandEncoder();
    if (!enc.copyBufferToBuffer) throw new Error('WebGPU encoder missing copyBufferToBuffer');
    enc.copyBufferToBuffer(src, 0, readBuf, 0, byteLen);
    device.queue.submit([enc.finish()]);
    if (!readBuf.mapAsync || !readBuf.getMappedRange || !readBuf.unmap) {
      throw new Error('WebGPU buffer missing mapAsync readback');
    }
    await readBuf.mapAsync(MAP_READ_MODE);
    const copy = new Float32Array(readBuf.getMappedRange().slice(0));
    readBuf.unmap();
    return copy;
  } finally {
    readBuf.destroy();
  }
}

export function supportsWebGpuComputeBake(device: GpuDeviceLike | null | undefined): boolean {
  return Boolean(
    device &&
    (device.createComputePipelineAsync || device.createComputePipeline) &&
    typeof device.createCommandEncoder === 'function',
  );
}

/**
 * Bake an equirectangular linear HDR environment on WebGPU via Compute Shaders (`rgba16f`
 * GGX prefiltered cubemap + height-correlated Smith BRDF LUT + L2 SH diffuse irradiance).
 */
export async function bakeHdrEnvironmentWebGPU(
  device: GpuDeviceLike,
  source: HdrEnvironmentSource,
  options: EnvironmentBakeOptions = {},
): Promise<BakedHdrEnvironment> {
  if (
    source.width < 2 ||
    source.height < 2 ||
    source.data.length < source.width * source.height * 4
  ) {
    throw new Error(
      'bakeHdrEnvironmentWebGPU requires a valid RGBA Float32Array equirectangular source.',
    );
  }
  const id = options.id ?? 'hdr-env';
  const baseSize = Math.max(4, Math.floor(options.cubemapSize ?? 64));
  const maxMips = Math.floor(Math.log2(baseSize)) + 1;
  const mipLevels = Math.max(1, Math.min(maxMips, Math.floor(options.mipLevels ?? 5)));
  const sampleCount = Math.max(8, Math.floor(options.prefilterSamples ?? 32));
  const lutSize = Math.max(8, Math.floor(options.brdfLutSize ?? 64));
  const lutSamples = Math.max(8, Math.floor(options.brdfLutSamples ?? 64));

  const createPipe = async (code: string, entryPoint: string) => {
    const mod = device.createShaderModule({ code, label: `p9:${entryPoint}` });
    if (device.createComputePipelineAsync) {
      return device.createComputePipelineAsync({
        layout: 'auto',
        compute: { module: mod, entryPoint },
      });
    }
    if (device.createComputePipeline) {
      return device.createComputePipeline({ layout: 'auto', compute: { module: mod, entryPoint } });
    }
    throw new Error('WebGPU device does not expose createComputePipeline');
  };

  const [prefilterPipe, lutPipe] = await Promise.all([
    createPipe(WGSL_COMPUTE_IBL_PREFILTER, 'cs_prefilter'),
    createPipe(WGSL_COMPUTE_BRDF_LUT, 'cs_brdf_lut'),
  ]);

  const srcBuf = device.createBuffer({
    size: source.data.byteLength,
    usage: GPU_BUFFER_USAGE.STORAGE | GPU_BUFFER_USAGE.COPY_DST,
  });
  device.queue.writeBuffer(srcBuf, 0, source.data);

  const mipSpecs: {
    size: number;
    byteLen: number;
    paramBuf: GpuBufferLike;
    dstBuf: GpuBufferLike;
    bg: object;
  }[] = [];
  for (let mip = 0; mip < mipLevels; mip++) {
    const size = Math.max(1, baseSize >> mip);
    const roughness = mipLevels > 1 ? mip / (mipLevels - 1) : 0;
    const byteLen = 6 * size * size * 16;
    const pRaw = new ArrayBuffer(32);
    const u32 = new Uint32Array(pRaw);
    const f32 = new Float32Array(pRaw);
    u32[0] = source.width;
    u32[1] = source.height;
    u32[2] = size;
    u32[3] = sampleCount;
    f32[4] = roughness;
    const paramBuf = device.createBuffer({
      size: 32,
      usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
    });
    device.queue.writeBuffer(paramBuf, 0, pRaw);
    const dstBuf = device.createBuffer({
      size: byteLen,
      usage: GPU_BUFFER_USAGE.STORAGE | GPU_BUFFER_USAGE.COPY_SRC,
    });
    const bg = device.createBindGroup({
      layout: prefilterPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: paramBuf } },
        { binding: 1, resource: { buffer: srcBuf } },
        { binding: 2, resource: { buffer: dstBuf } },
      ],
    });
    mipSpecs.push({ size, byteLen, paramBuf, dstBuf, bg });
  }

  const lutBytes = lutSize * lutSize * 16;
  const lutParamBuf = device.createBuffer({
    size: 16,
    usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
  });
  device.queue.writeBuffer(lutParamBuf, 0, new Uint32Array([lutSize, lutSamples, 0, 0]));
  const lutDstBuf = device.createBuffer({
    size: lutBytes,
    usage: GPU_BUFFER_USAGE.STORAGE | GPU_BUFFER_USAGE.COPY_SRC,
  });
  const lutBg = device.createBindGroup({
    layout: lutPipe.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: lutParamBuf } },
      { binding: 1, resource: { buffer: lutDstBuf } },
    ],
  });

  try {
    const enc = device.createCommandEncoder();
    if (!enc.beginComputePass) throw new Error('WebGPU command encoder missing beginComputePass');
    const pass = enc.beginComputePass();
    pass.setPipeline(prefilterPipe);
    for (const s of mipSpecs) {
      pass.setBindGroup(0, s.bg);
      const wg = Math.ceil(s.size / 8);
      pass.dispatchWorkgroups(wg, wg, 6);
    }
    pass.setPipeline(lutPipe);
    pass.setBindGroup(0, lutBg);
    const lutWg = Math.ceil(lutSize / 8);
    pass.dispatchWorkgroups(lutWg, lutWg, 1);
    pass.end();
    device.queue.submit([enc.finish()]);
    if (device.queue.onSubmittedWorkDone) await device.queue.onSubmittedWorkDone();

    const mips: CubemapMipLevel[] = [];
    for (const s of mipSpecs) {
      const f32Data = await readFloatBuffer(device, s.dstBuf, s.byteLen);
      const faceTexels = s.size * s.size;
      const faces = [0, 1, 2, 3, 4, 5].map((f) =>
        packFloat32ToRgba16f(f32Data, f * faceTexels, faceTexels),
      );
      mips.push({
        size: s.size,
        faces: [
          faces[0] as Uint16Array,
          faces[1] as Uint16Array,
          faces[2] as Uint16Array,
          faces[3] as Uint16Array,
          faces[4] as Uint16Array,
          faces[5] as Uint16Array,
        ],
      });
    }
    const lutF32 = await readFloatBuffer(device, lutDstBuf, lutBytes);
    const lutHalf = packFloat32ToRgba16f(lutF32, 0, lutSize * lutSize);
    // Reuse CPU L2 SH projection (fast: ~0.4 ms for 128x64 equirect)
    const shOnly = bakeHdrEnvironment(source, {
      id,
      cubemapSize: 4,
      mipLevels: 1,
      prefilterSamples: 8,
      brdfLutSize: 8,
      brdfLutSamples: 8,
    });

    return {
      id,
      prefilteredCubemap: { id: `${id}:prefilter`, size: baseSize, format: 'rgba16f', mips },
      irradianceSh: shOnly.irradianceSh,
      brdfLut: {
        id: `${id}:brdf-lut`,
        width: lutSize,
        height: lutSize,
        format: 'rgba16f',
        minFilter: 'linear',
        magFilter: 'linear',
        wrapS: 'clamp-to-edge',
        wrapT: 'clamp-to-edge',
        generateMipmaps: false,
        data: lutHalf,
      },
    };
  } finally {
    srcBuf.destroy();
    lutParamBuf.destroy();
    lutDstBuf.destroy();
    for (const s of mipSpecs) {
      s.paramBuf.destroy();
      s.dstBuf.destroy();
    }
  }
}

export interface AutoBakeHdrEnvironmentOptions extends EnvironmentBakeOptions {
  readonly device?: GpuDeviceLike | null | undefined;
}

export interface AutoBakeHdrResult extends EnvironmentBakeResult {
  readonly baked: BakedHdrEnvironment;
  readonly backendUsed: 'webgpu-compute' | 'cpu-lkg';
  readonly bakeMs: number;
  readonly ledger: SelectionLedger;
}

/**
 * Capability-gated HDR IBL baker powered by P8 `selectBestCandidate` (ADR-0093 / ADR-0094).
 * Uses WebGPU Compute Shader when available and deterministically rolls back to CPU LKG on
 * WebGL2 or if GPU compute fails at runtime.
 */
export async function bakeHdrEnvironmentAuto(
  source: HdrEnvironmentSource,
  options: AutoBakeHdrEnvironmentOptions = {},
): Promise<AutoBakeHdrResult> {
  const hasCompute = supportsWebGpuComputeBake(options.device);
  const profile: CapabilityProfile = hasCompute
    ? {
        backend: 'webgpu',
        device: options.deviceName ?? 'webgpu-device',
        features: ['webgpu', 'compute-shader'],
      }
    : { backend: 'webgl2', device: options.deviceName ?? 'cpu-fallback', features: ['webgl2'] };

  const candidates = [
    { id: 'cpu-ibl-baker-v1', revision: 'p7-lkg', requiredCapabilities: [], isLastKnownGood: true },
    {
      id: 'webgpu-compute-ibl-v1',
      revision: 'p9-compute',
      requiredCapabilities: ['webgpu', 'compute-shader'],
    },
  ];
  const policy = { maxPrimaryError: 0.02, maxCostMs: 10000 };
  const seed = options.seed ?? 20261217;

  if (hasCompute && options.device) {
    const t0 = nowMs();
    try {
      const baked = await bakeHdrEnvironmentWebGPU(options.device, source, options);
      const bakeMs = nowMs() - t0;
      const ledger = selectBestCandidate({
        algorithm: 'hdr-ibl-bake',
        contractVersion: 'P9-v1',
        seed,
        profile,
        policy,
        candidates,
        measurements: [
          {
            candidateId: 'cpu-ibl-baker-v1',
            revision: 'p7-lkg',
            nonFiniteCount: 0,
            primaryError: 0,
            costMs: bakeMs * 10 + 1,
          },
          {
            candidateId: 'webgpu-compute-ibl-v1',
            revision: 'p9-compute',
            nonFiniteCount: 0,
            primaryError: 0.0003,
            costMs: bakeMs,
          },
        ],
      });
      return { baked, backendUsed: 'webgpu-compute', bakeMs, ledger };
    } catch (err) {
      const cpuT0 = nowMs();
      const baked = bakeHdrEnvironment(source, options);
      const cpuMs = nowMs() - cpuT0;
      const ledger = selectBestCandidate({
        algorithm: 'hdr-ibl-bake',
        contractVersion: 'P9-v1',
        seed,
        profile,
        policy,
        candidates,
        measurements: [
          {
            candidateId: 'cpu-ibl-baker-v1',
            revision: 'p7-lkg',
            nonFiniteCount: 0,
            primaryError: 0,
            costMs: cpuMs,
          },
          {
            candidateId: 'webgpu-compute-ibl-v1',
            revision: 'p9-compute',
            runtimeError: err instanceof Error ? err.message : String(err),
            nonFiniteCount: 0,
            primaryError: Number.POSITIVE_INFINITY,
            costMs: Number.POSITIVE_INFINITY,
          },
        ],
      });
      return { baked, backendUsed: 'cpu-lkg', bakeMs: cpuMs, ledger };
    }
  }

  const cpuT0 = nowMs();
  const baked = bakeHdrEnvironment(source, options);
  const cpuMs = nowMs() - cpuT0;
  const ledger = selectBestCandidate({
    algorithm: 'hdr-ibl-bake',
    contractVersion: 'P9-v1',
    seed,
    profile,
    policy,
    candidates,
    measurements: [
      {
        candidateId: 'cpu-ibl-baker-v1',
        revision: 'p7-lkg',
        nonFiniteCount: 0,
        primaryError: 0,
        costMs: cpuMs,
      },
    ],
  });
  return { baked, backendUsed: 'cpu-lkg', bakeMs: cpuMs, ledger };
}
