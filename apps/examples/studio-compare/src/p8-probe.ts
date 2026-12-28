import {
  type CapabilityProfile,
  type CandidateBudgetPolicy,
  type CandidateMeasurement,
  type CandidateSpec,
  type HdrEnvironmentSource,
  type SelectionLedger,
  bakeHdrEnvironment,
  createStudioHdr,
  createWhiteFurnaceHdr,
  float16ToFloat32,
  selectBestCandidate,
} from '@ure/renderer-core';

const SOFTWARE_RE = /unknown|software|swiftshader|llvmpipe|warp|basic render/i;
const FIXED_SEED = 20261217;
const CUBEMAP_SIZE = 128;
const MIP_LEVELS = 6;
const SAMPLE_COUNT = 32;

const WGSL_IBL_PREFILTER_COMPUTE = /* wgsl */ `
const PI : f32 = 3.14159265359;
const TWO_PI : f32 = 6.28318530718;

struct Params {
  srcWidth : u32,
  srcHeight : u32,
  faceSize : u32,
  sampleCount : u32,
  roughness : f32,
  biasScale : f32,
  _pad0 : f32,
  _pad1 : f32,
};

@group(0) @binding(0) var<uniform> params : Params;
@group(0) @binding(1) var<storage, read> srcPixels : array<vec4<f32>>;
@group(0) @binding(2) var<storage, read_write> dstPixels : array<vec4<f32>>;

fn radicalInverseVdC(bitsIn : u32) -> f32 {
  var b = bitsIn;
  b = (b << 16u) | (b >> 16u);
  b = ((b & 0x55555555u) << 1u) | ((b & 0xAAAAAAAAu) >> 1u);
  b = ((b & 0x33333333u) << 2u) | ((b & 0xCCCCCCCCu) >> 2u);
  b = ((b & 0x0F0F0F0Fu) << 4u) | ((b & 0xF0F0F0F0u) >> 4u);
  b = ((b & 0x00FF00FFu) << 8u) | ((b & 0xFF00FF00u) >> 8u);
  return f32(b) * 2.3283064365386963e-10;
}

fn cubeFaceDirection(face : u32, u : f32, v : f32) -> vec3<f32> {
  var d : vec3<f32>;
  if (face == 0u) {
    d = vec3<f32>(1.0, -v, -u);
  } else if (face == 1u) {
    d = vec3<f32>(-1.0, -v, u);
  } else if (face == 2u) {
    d = vec3<f32>(u, 1.0, v);
  } else if (face == 3u) {
    d = vec3<f32>(u, -1.0, -v);
  } else if (face == 4u) {
    d = vec3<f32>(u, -v, 1.0);
  } else {
    d = vec3<f32>(-u, -v, -1.0);
  }
  return normalize(d);
}

fn sampleEquirect(dir : vec3<f32>) -> vec3<f32> {
  let w = i32(params.srcWidth);
  let h = i32(params.srcHeight);
  let u = atan2(dir.z, dir.x) / TWO_PI + 0.5;
  let v = acos(clamp(dir.y, -1.0, 1.0)) / PI;
  let fx = u * f32(w) - 0.5;
  let fy = v * f32(h) - 0.5;
  let ix = i32(floor(fx));
  let iy = i32(floor(fy));
  let x0 = ((ix % w) + w) % w;
  let x1 = (x0 + 1) % w;
  let y0 = clamp(iy, 0, h - 1);
  let y1 = clamp(y0 + 1, 0, h - 1);
  let tx = fx - floor(fx);
  let ty = clamp(fy - floor(fy), 0.0, 1.0);

  let c00 = srcPixels[u32(y0 * w + x0)].rgb;
  let c10 = srcPixels[u32(y0 * w + x1)].rgb;
  let c01 = srcPixels[u32(y1 * w + x0)].rgb;
  let c11 = srcPixels[u32(y1 * w + x1)].rgb;
  let w00 = (1.0 - tx) * (1.0 - ty);
  let w10 = tx * (1.0 - ty);
  let w01 = (1.0 - tx) * ty;
  let w11 = tx * ty;
  return c00 * w00 + c10 * w10 + c01 * w01 + c11 * w11;
}

@compute @workgroup_size(8, 8, 1)
fn cs_prefilter(@builtin(global_invocation_id) gid : vec3<u32>) {
  let size = params.faceSize;
  if (gid.x >= size || gid.y >= size || gid.z >= 6u) {
    return;
  }
  let u = (2.0 * (f32(gid.x) + 0.5)) / f32(size) - 1.0;
  let v = (2.0 * (f32(gid.y) + 0.5)) / f32(size) - 1.0;
  let N = cubeFaceDirection(gid.z, u, v);

  var color = vec3<f32>(0.0);
  if (params.roughness < 1e-4) {
    color = sampleEquirect(N);
  } else {
    let a = params.roughness * params.roughness;
    let a2 = a * a;
    let up = select(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, 1.0, 0.0), abs(N.y) < 0.999);
    let T = normalize(cross(up, N));
    let B = cross(N, T);
    var totalWeight = 0.0;
    let count = params.sampleCount;
    for (var i = 0u; i < count; i = i + 1u) {
      let xi1 = f32(i) / f32(count);
      let xi2 = radicalInverseVdC(i);
      let phi = TWO_PI * xi1;
      let cosTheta = sqrt((1.0 - xi2) / (1.0 + (a2 - 1.0) * xi2));
      let sinTheta = sqrt(max(0.0, 1.0 - cosTheta * cosTheta));
      let H = T * (sinTheta * cos(phi)) + B * (sinTheta * sin(phi)) + N * cosTheta;
      let nDotH = dot(N, H);
      let L = 2.0 * nDotH * H - N;
      let nDotL = dot(N, L);
      if (nDotL > 0.0) {
        color = color + sampleEquirect(L) * nDotL;
        totalWeight = totalWeight + nDotL;
      }
    }
    if (totalWeight > 0.0) {
      color = color / totalWeight;
    }
  }

  let idx = (gid.z * size * size) + (gid.y * size) + gid.x;
  dstPixels[idx] = vec4<f32>(max(color * params.biasScale, vec3<f32>(0.0)), 1.0);
}
`;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

function probeWebGL2Device(): CapabilityProfile {
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2');
  if (!gl) throw new Error('WebGL2 unavailable');
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  const device = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : 'unknown';
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  if (!device || SOFTWARE_RE.test(device)) {
    throw new Error(`Software/unknown WebGL2 rejected: ${device}`);
  }
  return {
    backend: 'webgl2',
    device,
    features: ['webgl2'],
  };
}

interface GpuComputeResult {
  mips: Float32Array[];
  wallMsMedian: number;
  gpuMsMedian: number | null;
}

async function runWebGpuComputePrefilter(
  device: GPUDevice,
  pipeline: GPUComputePipeline,
  hasTimestamp: boolean,
  source: HdrEnvironmentSource,
  baseSize: number,
  mipLevels: number,
  sampleCount: number,
  biasScale: number,
  rounds: number,
): Promise<GpuComputeResult> {
  const srcBuf = device.createBuffer({
    size: source.data.byteLength,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(
    srcBuf,
    0,
    source.data.buffer,
    source.data.byteOffset,
    source.data.byteLength,
  );

  const mipSpecs: {
    size: number;
    roughness: number;
    byteLen: number;
    paramBuf: GPUBuffer;
    dstBuf: GPUBuffer;
    bg: GPUBindGroup;
  }[] = [];
  for (let mip = 0; mip < mipLevels; mip++) {
    const size = Math.max(1, baseSize >> mip);
    const roughness = mipLevels > 1 ? mip / (mipLevels - 1) : 0;
    const byteLen = 6 * size * size * 16;
    const paramData = new ArrayBuffer(32);
    const u32 = new Uint32Array(paramData);
    const f32 = new Float32Array(paramData);
    u32[0] = source.width;
    u32[1] = source.height;
    u32[2] = size;
    u32[3] = sampleCount;
    f32[4] = roughness;
    f32[5] = biasScale;
    const paramBuf = device.createBuffer({
      size: 32,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(paramBuf, 0, paramData);
    const dstBuf = device.createBuffer({
      size: byteLen,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
    });
    const bg = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: paramBuf } },
        { binding: 1, resource: { buffer: srcBuf } },
        { binding: 2, resource: { buffer: dstBuf } },
      ],
    });
    mipSpecs.push({ size, roughness, byteLen, paramBuf, dstBuf, bg });
  }

  const querySet = hasTimestamp ? device.createQuerySet({ type: 'timestamp', count: 2 }) : null;
  const resolveBuf = hasTimestamp
    ? device.createBuffer({
        size: 16,
        usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
      })
    : null;
  const tsReadBuf = hasTimestamp
    ? device.createBuffer({ size: 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ })
    : null;

  const wallSamples: number[] = [];
  const gpuSamples: number[] = [];

  for (let r = 0; r < rounds; r++) {
    const t0 = performance.now();
    const enc = device.createCommandEncoder();
    const passDesc: GPUComputePassDescriptor = querySet
      ? { timestampWrites: { querySet, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 } }
      : {};
    const pass = enc.beginComputePass(passDesc);
    pass.setPipeline(pipeline);
    for (const spec of mipSpecs) {
      pass.setBindGroup(0, spec.bg);
      const wg = Math.ceil(spec.size / 8);
      pass.dispatchWorkgroups(wg, wg, 6);
    }
    pass.end();
    if (querySet && resolveBuf && tsReadBuf) {
      enc.resolveQuerySet(querySet, 0, 2, resolveBuf, 0);
      enc.copyBufferToBuffer(resolveBuf, 0, tsReadBuf, 0, 16);
    }
    device.queue.submit([enc.finish()]);
    await device.queue.onSubmittedWorkDone();
    wallSamples.push(performance.now() - t0);
    if (tsReadBuf) {
      await tsReadBuf.mapAsync(GPUMapMode.READ);
      const ts = new BigUint64Array(tsReadBuf.getMappedRange().slice(0));
      tsReadBuf.unmap();
      if (ts[1] !== undefined && ts[0] !== undefined && ts[1] > ts[0]) {
        gpuSamples.push(Number(ts[1] - ts[0]) / 1e6);
      }
    }
  }

  // Read back all 6 mips for exact verification against CPU LKG reference
  const mips: Float32Array[] = [];
  for (const spec of mipSpecs) {
    const readBuf = device.createBuffer({
      size: spec.byteLen,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    const enc = device.createCommandEncoder();
    enc.copyBufferToBuffer(spec.dstBuf, 0, readBuf, 0, spec.byteLen);
    device.queue.submit([enc.finish()]);
    await readBuf.mapAsync(GPUMapMode.READ);
    mips.push(new Float32Array(readBuf.getMappedRange().slice(0)));
    readBuf.unmap();
    readBuf.destroy();
  }

  srcBuf.destroy();
  for (const spec of mipSpecs) {
    spec.paramBuf.destroy();
    spec.dstBuf.destroy();
  }
  querySet?.destroy();
  resolveBuf?.destroy();
  tsReadBuf?.destroy();

  return {
    mips,
    wallMsMedian: median(wallSamples),
    gpuMsMedian: gpuSamples.length > 0 ? median(gpuSamples) : null,
  };
}

function compareCubemapMipsToCpu(
  gpuMips: Float32Array[],
  cpuMips: readonly { size: number; faces: readonly Uint16Array[] }[],
): { rmse: number; maxAbs: number; nonFinite: number; texelCount: number } {
  let sumSq = 0;
  let maxAbs = 0;
  let nonFinite = 0;
  let count = 0;

  for (let m = 0; m < cpuMips.length; m++) {
    const cpuMip = cpuMips[m];
    const gpuData = gpuMips[m];
    if (!cpuMip || !gpuData) continue;
    const faceTexels = cpuMip.size * cpuMip.size;
    for (let f = 0; f < 6; f++) {
      const cpuFace = cpuMip.faces[f];
      if (!cpuFace) continue;
      const faceBase = f * faceTexels * 4;
      for (let t = 0; t < faceTexels; t++) {
        for (let c = 0; c < 3; c++) {
          const gVal = gpuData[faceBase + t * 4 + c] ?? NaN;
          const cVal = float16ToFloat32(cpuFace[t * 4 + c] ?? 0);
          if (!Number.isFinite(gVal)) {
            nonFinite++;
            continue;
          }
          const d = Math.abs(gVal - cVal);
          if (d > maxAbs) maxAbs = d;
          sumSq += d * d;
          count++;
        }
      }
    }
  }
  return {
    rmse: count > 0 ? Math.sqrt(sumSq / count) : Number.POSITIVE_INFINITY,
    maxAbs,
    nonFinite,
    texelCount: count / 3,
  };
}

function measureWhiteFurnaceError(mips: Float32Array[]): number {
  let maxErr = 0;
  for (const data of mips) {
    for (let i = 0; i < data.length; i += 4) {
      for (let c = 0; c < 3; c++) {
        const v = data[i + c] ?? NaN;
        if (!Number.isFinite(v)) return Number.POSITIVE_INFINITY;
        const d = Math.abs(v - 1.0);
        if (d > maxErr) maxErr = d;
      }
    }
  }
  return maxErr;
}

export interface P8HardwareReport {
  schemaVersion: 1;
  timestamp: string;
  seed: number;
  workload: {
    algorithm: string;
    cubemapSize: number;
    mipLevels: number;
    sampleCount: number;
    totalTexels: number;
  };
  devices: {
    webgl2: CapabilityProfile;
    webgpu: CapabilityProfile;
  };
  validationErrors: string[];
  timings: {
    cpuLkgMs: number;
    webgpuComputeWallMs: number;
    webgpuComputeGpuMs: number | null;
    speedupVsCpu: number;
  };
  ledgers: {
    webgpuOptimal: SelectionLedger;
    webgl2CapabilityGate: SelectionLedger;
    rollbackToLkg: SelectionLedger;
  };
}

export async function runP8HardwareProbe(): Promise<P8HardwareReport> {
  const gl2Profile = probeWebGL2Device();

  const adapter = await navigator.gpu?.requestAdapter();
  if (!adapter) throw new Error('WebGPU adapter unavailable');
  const info = adapter.info;
  const gpuName = [info.vendor, info.architecture, info.device, info.description]
    .filter(Boolean)
    .join(' ')
    .trim();
  if (!gpuName || info.isFallbackAdapter || SOFTWARE_RE.test(gpuName)) {
    throw new Error(`Software/unknown WebGPU rejected: ${gpuName}`);
  }
  const hasTimestamp = adapter.features.has('timestamp-query');
  const device = await adapter.requestDevice({
    requiredFeatures: hasTimestamp ? ['timestamp-query'] : [],
  });

  const validationErrors: string[] = [];
  device.pushErrorScope('validation');

  const gpuProfile: CapabilityProfile = {
    backend: 'webgpu',
    device: gpuName,
    features: ['webgpu', 'compute-shader', ...(hasTimestamp ? ['timestamp-query'] : [])],
  };

  // Fixed deterministic HDR sources
  const studioHdr = createStudioHdr(256, 128);
  const furnaceHdr = createWhiteFurnaceHdr(64, 32);

  // 1. Measure CPU LKG baseline (bakeHdrEnvironment @ 128x6x6, 32 samples)
  const cpuT0 = performance.now();
  const cpuBaked = bakeHdrEnvironment(studioHdr, {
    id: 'p8-studio-cpu',
    cubemapSize: CUBEMAP_SIZE,
    mipLevels: MIP_LEVELS,
    prefilterSamples: SAMPLE_COUNT,
    brdfLutSize: 32,
    brdfLutSamples: 16,
  });
  const cpuMs = performance.now() - cpuT0;

  const cpuFurnace = bakeHdrEnvironment(furnaceHdr, {
    id: 'p8-furnace-cpu',
    cubemapSize: 16,
    mipLevels: 4,
    prefilterSamples: SAMPLE_COUNT,
    brdfLutSize: 16,
    brdfLutSamples: 16,
  });
  let cpuFurnaceErr = 0;
  for (const mip of cpuFurnace.prefilteredCubemap.mips) {
    for (const face of mip.faces) {
      for (let i = 0; i < face.length; i += 4) {
        for (let c = 0; c < 3; c++) {
          const d = Math.abs(float16ToFloat32(face[i + c] ?? 0) - 1.0);
          if (d > cpuFurnaceErr) cpuFurnaceErr = d;
        }
      }
    }
  }

  // 2. Compile WebGPU Compute Shader pipeline
  const mod = device.createShaderModule({ code: WGSL_IBL_PREFILTER_COMPUTE });
  const pipeline = await device.createComputePipelineAsync({
    layout: 'auto',
    compute: { module: mod, entryPoint: 'cs_prefilter' },
  });

  // 3. Measure Candidate A: Valid WebGPU Compute Shader (32 samples, unbiased)
  const gpuValid = await runWebGpuComputePrefilter(
    device,
    pipeline,
    hasTimestamp,
    studioHdr,
    CUBEMAP_SIZE,
    MIP_LEVELS,
    SAMPLE_COUNT,
    1.0,
    5,
  );
  const validDiff = compareCubemapMipsToCpu(gpuValid.mips, cpuBaked.prefilteredCubemap.mips);
  const gpuValidFurnace = await runWebGpuComputePrefilter(
    device,
    pipeline,
    false,
    furnaceHdr,
    16,
    4,
    SAMPLE_COUNT,
    1.0,
    1,
  );
  const validFurnaceErr = measureWhiteFurnaceError(gpuValidFurnace.mips);

  // 4. Measure Candidate B: Fast-but-wrong Compute Shader (2 samples + biased energy 0.72)
  const gpuBad = await runWebGpuComputePrefilter(
    device,
    pipeline,
    hasTimestamp,
    studioHdr,
    CUBEMAP_SIZE,
    MIP_LEVELS,
    2,
    0.72,
    3,
  );
  const badDiff = compareCubemapMipsToCpu(gpuBad.mips, cpuBaked.prefilteredCubemap.mips);
  const gpuBadFurnace = await runWebGpuComputePrefilter(
    device,
    pipeline,
    false,
    furnaceHdr,
    16,
    4,
    2,
    0.72,
    1,
  );
  const badFurnaceErr = measureWhiteFurnaceError(gpuBadFurnace.mips);

  const errScope = await device.popErrorScope();
  if (errScope) validationErrors.push(errScope.message);
  device.destroy();

  const policy: CandidateBudgetPolicy = {
    maxPrimaryError: 0.02,
    maxNamedErrors: { whiteFurnaceError: 0.01 },
    maxCostMs: 5000,
  };

  const candidates: readonly CandidateSpec[] = [
    {
      id: 'cpu-ibl-baker-v1',
      revision: 'p7-lkg',
      requiredCapabilities: [],
      isLastKnownGood: true,
      description: 'Deterministic CPU bakeHdrEnvironment (P7 Last-Known-Good)',
    },
    {
      id: 'webgpu-compute-ibl-v1',
      revision: 'p8-compute-32spp',
      requiredCapabilities: ['webgpu', 'compute-shader'],
      description: 'WebGPU Compute Shader GGX prefilter (8x8 workgroups, 32 spp)',
    },
    {
      id: 'webgpu-compute-ibl-fast-bad-v1',
      revision: 'p8-bad-2spp-biased',
      requiredCapabilities: ['webgpu', 'compute-shader'],
      description: 'Intentional fast-but-wrong 2-spp biased counterexample',
    },
    {
      id: 'webgpu-subgroup-ibl-v1',
      revision: 'p8-subgroups-exp',
      requiredCapabilities: ['webgpu', 'compute-shader', 'subgroups-f16-experimental'],
      description: 'Capability-gated subgroup candidate',
    },
  ];

  const cpuMeas: CandidateMeasurement = {
    candidateId: 'cpu-ibl-baker-v1',
    revision: 'p7-lkg',
    nonFiniteCount: 0,
    primaryError: 0,
    namedErrors: { whiteFurnaceError: cpuFurnaceErr, maxAbsDiff: 0 },
    costMs: cpuMs,
  };

  const gpuValidMeas: CandidateMeasurement = {
    candidateId: 'webgpu-compute-ibl-v1',
    revision: 'p8-compute-32spp',
    nonFiniteCount: validDiff.nonFinite,
    primaryError: validDiff.rmse,
    namedErrors: { whiteFurnaceError: validFurnaceErr, maxAbsDiff: validDiff.maxAbs },
    costMs: gpuValid.wallMsMedian,
  };

  const gpuBadMeas: CandidateMeasurement = {
    candidateId: 'webgpu-compute-ibl-fast-bad-v1',
    revision: 'p8-bad-2spp-biased',
    nonFiniteCount: badDiff.nonFinite,
    primaryError: badDiff.rmse,
    namedErrors: { whiteFurnaceError: badFurnaceErr, maxAbsDiff: badDiff.maxAbs },
    costMs: gpuBad.wallMsMedian,
  };

  // Scenario 1: WebGPU optimal selection (Compute wins, fast-bad rejected, subgroups gated)
  const webgpuOptimal = selectBestCandidate({
    algorithm: 'hdr-ibl-ggx-prefilter',
    contractVersion: 'P8-v1',
    seed: FIXED_SEED,
    profile: gpuProfile,
    policy,
    candidates,
    measurements: [cpuMeas, gpuValidMeas, gpuBadMeas],
  });

  // Scenario 2: WebGL2 capability gate (all WebGPU Compute candidates rejected cleanly, CPU LKG selected)
  const webgl2CapabilityGate = selectBestCandidate({
    algorithm: 'hdr-ibl-ggx-prefilter',
    contractVersion: 'P8-v1',
    seed: FIXED_SEED,
    profile: gl2Profile,
    policy,
    candidates,
    measurements: [cpuMeas],
  });

  // Scenario 3: Rollback proof (only LKG + fast-bad + simulated runtime failure -> rolls back to LKG)
  const rollbackToLkg = selectBestCandidate({
    algorithm: 'hdr-ibl-ggx-prefilter',
    contractVersion: 'P8-v1',
    seed: FIXED_SEED,
    profile: gpuProfile,
    policy,
    candidates: [
      candidates[0] as CandidateSpec,
      candidates[1] as CandidateSpec,
      candidates[2] as CandidateSpec,
    ],
    measurements: [
      cpuMeas,
      {
        candidateId: 'webgpu-compute-ibl-v1',
        revision: 'p8-compute-32spp',
        runtimeError: 'simulated shader compilation failure for rollback verification',
        nonFiniteCount: 0,
        primaryError: Number.POSITIVE_INFINITY,
        namedErrors: { whiteFurnaceError: Number.POSITIVE_INFINITY },
        costMs: Number.POSITIVE_INFINITY,
      },
      gpuBadMeas,
    ],
  });

  return {
    schemaVersion: 1,
    timestamp: new Date().toISOString(),
    seed: FIXED_SEED,
    workload: {
      algorithm: 'hdr-ibl-ggx-prefilter',
      cubemapSize: CUBEMAP_SIZE,
      mipLevels: MIP_LEVELS,
      sampleCount: SAMPLE_COUNT,
      totalTexels: validDiff.texelCount,
    },
    devices: {
      webgl2: gl2Profile,
      webgpu: gpuProfile,
    },
    validationErrors,
    timings: {
      cpuLkgMs: cpuMs,
      webgpuComputeWallMs: gpuValid.wallMsMedian,
      webgpuComputeGpuMs: gpuValid.gpuMsMedian,
      speedupVsCpu: gpuValid.wallMsMedian > 0 ? cpuMs / gpuValid.wallMsMedian : 0,
    },
    ledgers: {
      webgpuOptimal,
      webgl2CapabilityGate,
      rollbackToLkg,
    },
  };
}
