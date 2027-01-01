import {
  toneMappingModeToInt,
  type DrawDecalsCommand,
  type DecalPattern,
} from '@ure/renderer-core';
import {
  GPU_BUFFER_USAGE,
  compilePipelineAsync,
  type GpuBufferLike,
  type GpuDeviceLike,
  type GpuRenderPassEncoderLike,
  type GpuTextureViewLike,
} from './gpu-types';
import type { Pipeline } from './mesh-pipeline';
import type { MeshTexture } from './mesh-texture';
import type { WebGpuResourceStore } from './webgpu-resources';
import { InverseVP, color, put } from './uniform-helpers';
import { WGSL_DECAL } from './wgsl-decal';

const patterns: Readonly<Record<DecalPattern, number>> = {
  texture: 0,
  'rune-circle': 1,
  scorch: 2,
  crack: 3,
  puddle: 4,
  'impact-ring': 5,
  frost: 6,
  'move-click': 7,
  'target-ring': 8,
  'skillshot-line': 9,
};
interface Slot {
  buffer: GpuBufferLike;
  depth: GpuTextureViewLike;
  map: MeshTexture;
  pipeline: Pipeline;
  group: object;
}
export class DecalPass {
  private readonly data = new Float32Array(100);
  private readonly inverse = new InverseVP();
  private readonly slots: Slot[] = [];
  private readonly pipelines = new Map<string, Map<number, Pipeline>>();
  private readonly inFlight = new Map<string, Promise<Pipeline>>();
  private readonly constant = { r: 0, g: 0, b: 0, a: 0 };
  private readonly shader;
  private cursor = 0;
  public constructor(
    private readonly device: GpuDeviceLike,
    private readonly store: WebGpuResourceStore,
    private readonly white: MeshTexture,
  ) {
    this.shader = device.createShaderModule({ label: 'ure.wgsl.decal', code: WGSL_DECAL });
  }
  public begin() {
    this.cursor = 0;
  }
  private descriptor(format: string, depth: boolean, mrt: boolean, mask: number, samples: 1 | 4) {
    const module = this.shader;
    return {
      layout: 'auto' as const,
      vertex: { module, entryPoint: 'vs_decal', buffers: [] },
      fragment: {
        module,
        entryPoint: mrt ? 'fs_decal_mrt' : 'fs_decal',
        targets: [
          {
            format,
            blend: {
              color: { srcFactor: 'src-alpha' as const, dstFactor: 'one-minus-src-alpha' as const },
              alpha: { srcFactor: 'src-alpha' as const, dstFactor: 'one-minus-src-alpha' as const },
            },
          },
          ...(mrt
            ? [
                {
                  format: 'rgba16float',
                  writeMask: mask,
                  blend: {
                    color: {
                      srcFactor: 'src-alpha' as const,
                      dstFactor: 'one-minus-src-alpha' as const,
                    },
                    alpha: {
                      srcFactor: 'constant' as const,
                      dstFactor: 'one-minus-src-alpha' as const,
                    },
                  },
                } as const,
              ]
            : []),
        ],
      },
      primitive: { topology: 'triangle-list' as const, cullMode: 'front' as const },
      ...(depth
        ? {
            depthStencil: {
              format: 'depth24plus' as const,
              depthWriteEnabled: false,
              depthCompare: 'always' as const,
            },
          }
        : {}),
      ...(samples > 1 ? { multisample: { count: samples } } : {}),
    };
  }
  private resolve(format: string, depth: boolean, mrt: boolean, mask: number, samples: 1 | 4) {
    let cache = this.pipelines.get(format);
    if (!cache) {
      cache = new Map();
      this.pipelines.set(format, cache);
    }
    const key = mask | (depth ? 16 : 0) | (mrt ? 32 : 0) | (samples > 1 ? 64 : 0);
    let pipeline = cache.get(key);
    if (!pipeline) {
      pipeline = this.device.createRenderPipeline(
        this.descriptor(format, depth, mrt, mask, samples),
      );
      cache.set(key, pipeline);
    }
    return pipeline;
  }
  public async prewarm(
    format: string,
    depth: boolean,
    mrt: boolean,
    samples: 1 | 4,
    isStale: () => boolean,
  ): Promise<('cached' | 'compiled')[]> {
    let cache = this.pipelines.get(format);
    if (!cache) {
      cache = new Map();
      this.pipelines.set(format, cache);
    }
    const masks = mrt ? [0, 4, 12, 15] : [0];
    return Promise.all(
      masks.map(async (mask) => {
        const key = mask | (depth ? 16 : 0) | (mrt ? 32 : 0) | (samples > 1 ? 64 : 0);
        if (cache.has(key)) return 'cached' as const;
        const fullKey = `${format}|${key}`;
        const pending = this.inFlight.get(fullKey);
        if (pending) {
          await pending;
          return 'cached' as const;
        }
        const task = compilePipelineAsync(
          this.device,
          this.descriptor(format, depth, mrt, mask, samples),
        );
        this.inFlight.set(fullKey, task);
        try {
          const pipeline = await task;
          if (!isStale() && !cache.has(key)) cache.set(key, pipeline);
          return 'compiled' as const;
        } finally {
          if (this.inFlight.get(fullKey) === task) this.inFlight.delete(fullKey);
        }
      }),
    );
  }
  public draw(
    pass: GpuRenderPassEncoderLike,
    cmd: DrawDecalsCommand,
    depth: GpuTextureViewLike,
    format: string,
    hasDepth: boolean,
    mrt: boolean,
    samples: 1 | 4 = 1,
  ) {
    const d = this.data,
      { sun, ambient, postProcess: post } = cmd.environment;
    d.set(cmd.camera.viewProjectionMatrix.elements);
    this.inverse.write(d, 16, cmd.camera);
    put(d, 76, sun.direction.x, sun.direction.y, sun.direction.z, sun.intensity);
    color(d, 80, sun.color, 0);
    color(d, 84, ambient.skyColor, ambient.intensity);
    color(d, 88, ambient.groundColor, 0);
    const mode = toneMappingModeToInt(post.toneMapping);
    put(d, 92, cmd.applyOutputEncoding ? mode : -1, post.exposure, post.gamma, 0);
    put(d, 96, cmd.viewportPhysicalWidth, cmd.viewportPhysicalHeight, 0, 0);
    const start = this.cursor;
    for (let i = 0; i < cmd.decals.length; i++) {
      const decal = cmd.decals[i];
      if (!decal) continue;
      const wet = mrt && decal.wetnessBoost > 0.01 && !!pass.setBlendConstant;
      // Puddles replace normals. Other wet stamps preserve them. Dry stamps only affect B.
      const mask = wet
        ? decal.pattern === 'puddle'
          ? 15
          : 12
        : mrt && decal.roughnessOverride >= 0
          ? 4
          : 0;
      const pipeline = this.resolve(format, hasDepth, mrt, mask, samples);
      pass.setPipeline(pipeline);
      if (wet) {
        this.constant.a = decal.wetnessBoost;
        pass.setBlendConstant?.(this.constant);
      }
      d[98] =
        decal.roughnessOverride < 0 ? 0.055 : Math.max(0.04, Math.min(1, decal.roughnessOverride));
      const m = decal.modelMatrix.elements;
      d.set(m, 32);
      d.set(decal.invModelMatrix.elements, 48);
      color(d, 64, decal.color, decal.color.a);
      color(d, 68, decal.emissiveColor, decal.emissiveIntensity);
      put(d, 72, m[4] ?? 0, m[5] ?? 1, m[6] ?? 0, decal.opacity);
      d[83] = patterns[decal.pattern];
      d[91] = decal.angleFade;
      d[95] = decal.phase;
      const handle = decal.albedoTexture;
      const map = (handle && this.store.textures.get(handle.id)) ?? this.white;
      let slot = this.slots[this.cursor];
      if (!slot || slot.depth !== depth || slot.map !== map || slot.pipeline !== pipeline) {
        const buffer =
          slot?.buffer ??
          this.device.createBuffer({
            size: d.byteLength,
            usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
          });
        const group = this.device.createBindGroup({
          layout: pipeline.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer } },
            { binding: 1, resource: depth },
            { binding: 2, resource: map.view },
            { binding: 3, resource: map.sampler },
          ],
        });
        slot = { buffer, group, pipeline, depth, map };
        this.slots[this.cursor] = slot;
      }
      this.cursor++;
      this.device.queue.writeBuffer(slot.buffer, 0, d);
      pass.setBindGroup(0, slot.group);
      pass.draw(36, 1);
    }
    return this.cursor - start;
  }
  public dispose() {
    for (const slot of this.slots) slot.buffer.destroy();
    this.slots.length = 0;
  }
}
