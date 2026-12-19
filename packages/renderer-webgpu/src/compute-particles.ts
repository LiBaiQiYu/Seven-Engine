import {
  GPU_BUFFER_USAGE,
  type GpuBufferLike,
  type GpuCommandEncoderLike,
  type GpuDeviceLike,
  type GpuRenderPassEncoderLike,
  type GpuShaderModuleLike,
} from './gpu-types';
import { WGSL_COMPUTE_PARTICLE_RENDER, WGSL_COMPUTE_PARTICLES } from './wgsl-compute-particles';

export { WGSL_COMPUTE_PARTICLE_RENDER, WGSL_COMPUTE_PARTICLES };

export const COMPUTE_PARTICLE_FLOATS = 12;
export const COMPUTE_PARTICLE_BYTES = COMPUTE_PARTICLE_FLOATS * 4;
export const COMPUTE_PARTICLE_WORKGROUP_SIZE = 64;
export const MAX_COMPUTE_ATTRACTORS = 4;

export interface ComputeVec3Like {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface ComputeMat4Like {
  readonly elements: Float32Array | readonly number[];
}

export interface ComputeAttractor {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly mass: number;
}

export interface ComputeParticleSystemOptions {
  /** Number of GPU-resident particles (`>= 1`, default `24576`). */
  readonly count?: number | undefined;
  /** Deterministic PRNG seed used when generating initial state and respawns. */
  readonly seed?: number | undefined;
  /** Spawn sphere radius when generating default seed particles (default `6`). */
  readonly radius?: number | undefined;
  /** Optional caller-supplied initial particle array (`count * COMPUTE_PARTICLE_FLOATS` floats). */
  readonly initialData?: Float32Array | undefined;
}

export interface ComputeParticleStepParams {
  readonly dt: number;
  readonly time: number;
  readonly damping?: number | undefined;
  readonly maxSpeed?: number | undefined;
  readonly curlStrength?: number | undefined;
  readonly curlFrequency?: number | undefined;
  readonly softening?: number | undefined;
  readonly respawnCenter?: ComputeVec3Like | undefined;
  readonly respawnRadius?: number | undefined;
  readonly attractors?: readonly ComputeAttractor[] | undefined;
}

type Pipeline = ReturnType<GpuDeviceLike['createRenderPipeline']>;
type ComputePipeline =
  NonNullable<GpuDeviceLike['createComputePipeline']> extends (...args: never[]) => infer R
    ? R
    : never;

/** Detect whether a WebGPU device genuinely exposes compute pipeline execution (never fakes on WebGL2). */
export function supportsWebGpuComputeParticles(device: GpuDeviceLike | null | undefined): boolean {
  return Boolean(
    device &&
    typeof device.createComputePipeline === 'function' &&
    typeof device.createCommandEncoder === 'function',
  );
}

/** Generate deterministic seed particle data (`[pos.xyz, life, vel.xyz, maxLife, color.rgb, size]`). */
export function buildDefaultComputeParticles(
  count: number,
  seed: number = 1337,
  radius: number = 6,
): Float32Array {
  const out = new Float32Array(count * COMPUTE_PARTICLE_FLOATS);
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = 0; i < count; i++) {
    const base = i * COMPUTE_PARTICLE_FLOATS;
    const u = next() * 2 - 1;
    const theta = next() * Math.PI * 2;
    const s = Math.sqrt(Math.max(0, 1 - u * u));
    const r = radius * (0.25 + 0.75 * Math.sqrt(next()));
    const dx = s * Math.cos(theta);
    const dy = u;
    const dz = s * Math.sin(theta);
    const px = dx * r;
    const py = dy * r;
    const pz = dz * r;
    const maxLife = 3 + next() * 5;
    const life = next() * maxLife;
    const tx = -dz;
    const tz = dx;
    const spd = 0.6 + next() * 1.4;
    const heat = next();
    out[base] = px;
    out[base + 1] = py;
    out[base + 2] = pz;
    out[base + 3] = life;
    out[base + 4] = tx * spd;
    out[base + 5] = (next() - 0.5) * 0.4;
    out[base + 6] = tz * spd;
    out[base + 7] = maxLife;
    out[base + 8] = 0.35 + heat * 0.95;
    out[base + 9] = 0.55 + heat * 0.45;
    out[base + 10] = 1.15 - heat * 0.55;
    out[base + 11] = 0.04 + next() * 0.08;
  }
  return out;
}

/**
 * GPU-resident WebGPU compute particle simulation with ping-pong storage buffers (`>= 20,000`
 * particles, zero per-frame CPU particle copies, gravitational attractors + Curl-Noise, direct
 * vertex-buffer instanced billboard rendering, and explicit device-loss recovery, ADR-0104).
 */
export class GpuComputeParticleSystem {
  public readonly count: number;
  public readonly workgroupCount: number;
  private readonly seed: number;
  private readonly initialSeed: Float32Array;
  private readonly simScratch = new Float32Array(32);
  private readonly simScratchU32 = new Uint32Array(this.simScratch.buffer);
  private readonly renderScratch = new Float32Array(24);
  private readonly renderPipelines = new Map<string, Pipeline>();

  private device: GpuDeviceLike | null = null;
  private buffers: [GpuBufferLike, GpuBufferLike] | null = null;
  private simUniform: GpuBufferLike | null = null;
  private renderUniform: GpuBufferLike | null = null;
  private computePipe: ComputePipeline | null = null;
  private computeGroups: [object, object] | null = null;
  private renderShader: GpuShaderModuleLike | null = null;
  private renderGroup: object | null = null;
  private ping = 0;
  private lost = false;

  public constructor(device: GpuDeviceLike, options: ComputeParticleSystemOptions = {}) {
    if (!supportsWebGpuComputeParticles(device)) {
      throw new Error('GpuComputeParticleSystem requires WebGPU compute pipeline support.');
    }
    this.count = Math.max(1, Math.floor(options.count ?? 24576));
    this.workgroupCount = Math.ceil(this.count / COMPUTE_PARTICLE_WORKGROUP_SIZE);
    this.seed = (options.seed ?? 1337) >>> 0;
    const expectedFloats = this.count * COMPUTE_PARTICLE_FLOATS;
    if (options.initialData) {
      if (options.initialData.length < expectedFloats) {
        throw new RangeError('initialData is smaller than count * COMPUTE_PARTICLE_FLOATS.');
      }
      this.initialSeed = options.initialData.slice(0, expectedFloats);
    } else {
      this.initialSeed = buildDefaultComputeParticles(this.count, this.seed, options.radius ?? 6);
    }
    this.initGpu(device);
  }

  public get isDeviceLost(): boolean {
    return this.lost;
  }

  /** Advance particle simulation completely on the GPU (uploads only the 128-byte uniform block). */
  public step(encoder: GpuCommandEncoderLike, params: ComputeParticleStepParams): boolean {
    if (this.lost || !this.device || !this.computePipe || !this.computeGroups || !this.simUniform) {
      return false;
    }
    if (typeof encoder.beginComputePass !== 'function') return false;

    const s = this.simScratch;
    const u = this.simScratchU32;
    s[0] = params.dt;
    s[1] = params.time;
    s[2] = params.damping ?? 0.08;
    s[3] = params.maxSpeed ?? 18;
    const attractors = params.attractors ?? [];
    const attractorCount = Math.min(attractors.length, MAX_COMPUTE_ATTRACTORS);
    s[4] = params.curlStrength ?? 1.4;
    s[5] = params.curlFrequency ?? 0.35;
    s[6] = attractorCount;
    s[7] = params.softening ?? 0.25;
    const center = params.respawnCenter;
    s[8] = center?.x ?? 0;
    s[9] = center?.y ?? 0;
    s[10] = center?.z ?? 0;
    s[11] = params.respawnRadius ?? 6;
    for (let i = 0; i < MAX_COMPUTE_ATTRACTORS; i++) {
      const a = attractors[i];
      const off = 12 + i * 4;
      s[off] = a?.x ?? 0;
      s[off + 1] = a?.y ?? 0;
      s[off + 2] = a?.z ?? 0;
      s[off + 3] = a?.mass ?? 0;
    }
    u[28] = this.count;
    u[29] = this.seed;
    u[30] = 0;
    u[31] = 0;

    this.device.queue.writeBuffer(this.simUniform, 0, s);
    const group = this.ping === 0 ? this.computeGroups[0] : this.computeGroups[1];
    const pass = encoder.beginComputePass();
    pass.setPipeline(this.computePipe);
    pass.setBindGroup(0, group);
    pass.dispatchWorkgroups(this.workgroupCount);
    pass.end();
    this.ping = 1 - this.ping;
    return true;
  }

  /** Render GPU-resident particles directly from the active storage buffer as instanced billboards. */
  public render(
    pass: GpuRenderPassEncoderLike,
    viewProj: ComputeMat4Like,
    right: ComputeVec3Like,
    up: ComputeVec3Like,
    format: string,
    hasDepth: boolean,
    samples: 1 | 4 = 1,
    mrt: boolean = false,
  ): boolean {
    if (this.lost || !this.device || !this.buffers || !this.renderUniform || !this.renderShader) {
      return false;
    }
    const r = this.renderScratch;
    r.set(viewProj.elements, 0);
    r[16] = right.x;
    r[17] = right.y;
    r[18] = right.z;
    r[19] = 0;
    r[20] = up.x;
    r[21] = up.y;
    r[22] = up.z;
    r[23] = 0;
    this.device.queue.writeBuffer(this.renderUniform, 0, r);

    const pipeline = this.getOrCreateRenderPipeline(format, hasDepth, samples, mrt);
    const group = (this.renderGroup ??= this.device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: this.renderUniform } }],
    }));
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, group);
    const activeBuf = this.ping === 0 ? this.buffers[0] : this.buffers[1];
    pass.setVertexBuffer(0, activeBuf);
    pass.draw(6, this.count);
    return true;
  }

  /** Drop dead GPU references after device loss while retaining the deterministic seed snapshot. */
  public handleDeviceLost(): void {
    this.lost = true;
    this.releaseHandles(false);
  }

  /** Recreate GPU buffers, pipelines, and bind groups on a recovered WebGPU device. */
  public restore(nextDevice: GpuDeviceLike): void {
    if (!supportsWebGpuComputeParticles(nextDevice)) {
      throw new Error('Cannot restore GpuComputeParticleSystem without compute support.');
    }
    this.releaseHandles(this.device === nextDevice && !this.lost);
    this.lost = false;
    this.ping = 0;
    this.initGpu(nextDevice);
  }

  public dispose(): void {
    this.releaseHandles(!this.lost);
    this.lost = true;
  }

  private initGpu(device: GpuDeviceLike): void {
    this.device = device;
    const byteLength = this.count * COMPUTE_PARTICLE_BYTES;
    const usage = GPU_BUFFER_USAGE.STORAGE | GPU_BUFFER_USAGE.VERTEX | GPU_BUFFER_USAGE.COPY_DST;
    const bufA = device.createBuffer({ label: 'ure.compute-particles.a', size: byteLength, usage });
    const bufB = device.createBuffer({ label: 'ure.compute-particles.b', size: byteLength, usage });
    device.queue.writeBuffer(bufA, 0, this.initialSeed);
    device.queue.writeBuffer(bufB, 0, this.initialSeed);
    this.buffers = [bufA, bufB];

    this.simUniform = device.createBuffer({
      label: 'ure.compute-particles.sim',
      size: this.simScratch.byteLength,
      usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
    });
    this.renderUniform = device.createBuffer({
      label: 'ure.compute-particles.render',
      size: this.renderScratch.byteLength,
      usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
    });

    const createCompute = device.createComputePipeline;
    if (typeof createCompute !== 'function') {
      throw new Error('WebGPU device missing createComputePipeline.');
    }
    const simShader = device.createShaderModule({
      label: 'ure.compute-particles.wgsl',
      code: WGSL_COMPUTE_PARTICLES,
    });
    const pipe = createCompute.call(device, {
      label: 'ure.compute-particles.pipe',
      layout: 'auto',
      compute: { module: simShader, entryPoint: 'cs_particles' },
    });
    this.computePipe = pipe;
    const layout = pipe.getBindGroupLayout(0);
    this.computeGroups = [
      device.createBindGroup({
        layout,
        entries: [
          { binding: 0, resource: { buffer: this.simUniform } },
          { binding: 1, resource: { buffer: bufA } },
          { binding: 2, resource: { buffer: bufB } },
        ],
      }),
      device.createBindGroup({
        layout,
        entries: [
          { binding: 0, resource: { buffer: this.simUniform } },
          { binding: 1, resource: { buffer: bufB } },
          { binding: 2, resource: { buffer: bufA } },
        ],
      }),
    ];
    this.renderShader = device.createShaderModule({
      label: 'ure.compute-particles.render.wgsl',
      code: WGSL_COMPUTE_PARTICLE_RENDER,
    });
  }

  private getOrCreateRenderPipeline(
    format: string,
    hasDepth: boolean,
    samples: 1 | 4,
    mrt: boolean,
  ): Pipeline {
    const key = `${format}:${hasDepth ? 1 : 0}:${samples}:${mrt ? 1 : 0}`;
    let pipe = this.renderPipelines.get(key);
    if (pipe) return pipe;
    if (!this.device || !this.renderShader) {
      throw new Error('GpuComputeParticleSystem not initialized.');
    }
    const add = { srcFactor: 'one', dstFactor: 'one' } as const;
    pipe = this.device.createRenderPipeline({
      layout: 'auto',
      vertex: {
        module: this.renderShader,
        entryPoint: 'vs_particle',
        buffers: [
          {
            arrayStride: COMPUTE_PARTICLE_BYTES,
            stepMode: 'instance',
            attributes: [
              { format: 'float32x4', offset: 0, shaderLocation: 0 },
              { format: 'float32x4', offset: 16, shaderLocation: 1 },
              { format: 'float32x4', offset: 32, shaderLocation: 2 },
            ],
          },
        ],
      },
      fragment: {
        module: this.renderShader,
        entryPoint: mrt ? 'fs_particle_mrt' : 'fs_particle',
        targets: [
          { format, blend: { color: add, alpha: add } },
          ...(mrt ? [{ format: 'rgba16float', writeMask: 0 }] : []),
        ],
      },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      ...(hasDepth
        ? {
            depthStencil: {
              format: 'depth24plus',
              depthWriteEnabled: false,
              depthCompare: 'less-equal',
            },
          }
        : {}),
      ...(samples > 1 ? { multisample: { count: samples } } : {}),
    });
    this.renderPipelines.set(key, pipe);
    return pipe;
  }

  private releaseHandles(destroyGpu: boolean): void {
    if (destroyGpu) {
      if (this.buffers) {
        this.buffers[0].destroy();
        this.buffers[1].destroy();
      }
      this.simUniform?.destroy();
      this.renderUniform?.destroy();
    }
    this.buffers = null;
    this.simUniform = null;
    this.renderUniform = null;
    this.computePipe = null;
    this.computeGroups = null;
    this.renderShader = null;
    this.renderGroup = null;
    this.renderPipelines.clear();
    this.device = null;
  }
}
