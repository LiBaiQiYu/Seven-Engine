import {
  type DrawSurfaceStrandsCommand,
  type MaterialShaderExtension,
  SURFACE_STRAND_FLOATS,
  toneMappingModeToInt,
} from '@ure/renderer-core';
import {
  GPU_BUFFER_USAGE,
  GPU_TEXTURE_USAGE,
  type GpuBufferLike,
  type GpuDeviceLike,
  type GpuRenderPassEncoderLike,
  type GpuShaderModuleLike,
  type GpuTextureLike,
  type GpuTextureViewLike,
} from './gpu-types';
import type { WebGpuResourceStore } from './webgpu-resources';
import { WGSL_SURFACE_STRAND_SHADER, patchWgslStrandShader } from './wgsl-surface-strand';

type StrandPipeline = ReturnType<GpuDeviceLike['createRenderPipeline']>;

interface CachedStrandBuffer {
  buffer: GpuBufferLike;
  capacityFloats: number;
  version: number | undefined;
  dataRef: Float32Array | null;
}

interface StrandDrawSlot {
  uniform: GpuBufferLike;
  pipeline: StrandPipeline;
  shadowView: GpuTextureViewLike;
  group: object;
}

// Uniform layout (floats): vp(16) + lightVP(64) + camera(4) + sun(4) + light(4) + sky(4) +
// ground(4) + encoding(4) + shadow(4) + splits(4) + viewRow(4) + strandParams(4) + backlit(4) +
// lodMeta(4) + extraDirMeta(4) + extraDirDirs(16) + extraDirColors(16) + ext(32) = 196 floats.
const STRAND_UNIFORM_FLOATS = 196;
const STRAND_STRIDE_BYTES = SURFACE_STRAND_FLOATS * 4;
const MAX_EXTRA_DIRS = 4;

/**
 * WebGPU GPU-instanced view-aligned surface strands / micro-cards pass (`ADR-0133`).
 * Renders tapered 3-vertex triangles per instance directly from `@builtin(vertex_index)` with
 * cached instance VBOs, per-extension shader module cache, `minPixelWidth` clamping,
 * root AO, Kajiya-Kay sheen, backlit translucency, and CSM/single shadows.
 */
export class SurfaceStrandPass {
  private readonly modules = new Map<string, GpuShaderModuleLike>();
  private readonly pipelines = new Map<string, StrandPipeline>();
  private readonly buffers = new Map<string, CachedStrandBuffer>();
  private readonly slots: StrandDrawSlot[] = [];
  private readonly uniformData = new Float32Array(STRAND_UNIFORM_FLOATS);
  private readonly emptyDepthTex: GpuTextureLike;
  private readonly emptyDepthView: GpuTextureViewLike;
  private cursor = 0;
  private format = 'bgra8unorm';
  private depth = true;
  private mrt = false;
  private samples: 1 | 4 = 1;

  public constructor(
    private readonly device: GpuDeviceLike,
    private readonly store: WebGpuResourceStore,
  ) {
    this.emptyDepthTex = device.createTexture({
      label: 'ure.strands.empty-shadow',
      size: { width: 1, height: 1 },
      format: 'depth24plus',
      usage: GPU_TEXTURE_USAGE.TEXTURE_BINDING,
    });
    this.emptyDepthView = this.emptyDepthTex.createView();
  }

  public begin(format: string, depth: boolean, mrt: boolean, reset: boolean, samples: 1 | 4 = 1) {
    this.format = format;
    this.depth = depth;
    this.mrt = mrt;
    this.samples = samples;
    if (reset) this.cursor = 0;
  }

  public draw(pass: GpuRenderPassEncoderLike, cmd: DrawSurfaceStrandsCommand): boolean {
    const { batch, activeCount, environment: env, shadowMap, lightViewProjection } = cmd;
    if (activeCount <= 0 || batch.instanceCount <= 0) return false;
    const neededFloats = batch.instanceCount * SURFACE_STRAND_FLOATS;
    if (neededFloats <= 0 || batch.instanceData.length < neededFloats) return false;

    const instBuf = this.ensureInstanceBuffer(batch, neededFloats);
    const ext = batch.shaderExtension ?? null;
    const pipeline = this.resolvePipeline(ext);

    const shadowRec =
      batch.receiveShadow !== false && env.shadows.enabled && shadowMap && lightViewProjection
        ? this.store.shadowMaps.get(shadowMap.id)
        : undefined;
    const shadowView = shadowRec?.view ?? this.emptyDepthView;

    let slot = this.slots[this.cursor];
    if (!slot || slot.pipeline !== pipeline || slot.shadowView !== shadowView) {
      const uniform =
        slot?.uniform ??
        this.device.createBuffer({
          label: 'ure.strands.uniforms',
          size: STRAND_UNIFORM_FLOATS * 4,
          usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
        });
      const group = this.device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: uniform } },
          { binding: 1, resource: shadowView },
        ],
      });
      slot = { uniform, pipeline, shadowView, group };
      this.slots[this.cursor] = slot;
    }
    this.cursor++;

    this.packUniforms(cmd, Boolean(shadowRec));
    this.device.queue.writeBuffer(slot.uniform, 0, this.uniformData);

    pass.setPipeline(pipeline);
    pass.setBindGroup(0, slot.group);
    pass.setVertexBuffer(0, instBuf);
    pass.draw(3, activeCount, 0, 0);
    return true;
  }

  public dispose(): void {
    for (const s of this.slots) s.uniform.destroy();
    this.slots.length = 0;
    for (const b of this.buffers.values()) b.buffer.destroy();
    this.buffers.clear();
    this.pipelines.clear();
    this.modules.clear();
    this.emptyDepthTex.destroy();
  }

  private ensureInstanceBuffer(
    batch: DrawSurfaceStrandsCommand['batch'],
    neededFloats: number,
  ): GpuBufferLike {
    let rec = this.buffers.get(batch.id);
    if (!rec || rec.capacityFloats < neededFloats) {
      rec?.buffer.destroy();
      const cap = Math.max(neededFloats, SURFACE_STRAND_FLOATS * 16);
      const buffer = this.device.createBuffer({
        label: 'ure.strands.instances',
        size: cap * 4,
        usage: GPU_BUFFER_USAGE.VERTEX | GPU_BUFFER_USAGE.COPY_DST,
      });
      rec = { buffer, capacityFloats: cap, version: undefined, dataRef: null };
      this.buffers.set(batch.id, rec);
    }
    if (
      batch.version === undefined ||
      rec.version !== batch.version ||
      rec.dataRef !== batch.instanceData
    ) {
      this.device.queue.writeBuffer(rec.buffer, 0, batch.instanceData, 0, neededFloats);
      rec.version = batch.version;
      rec.dataRef = batch.instanceData;
    }
    return rec.buffer;
  }

  private resolvePipeline(ext: MaterialShaderExtension | null): StrandPipeline {
    const extKey = ext?.wgsl?.vertexTransform || ext?.wgsl?.vertexHeader ? ext.id : '';
    const pipeKey = `${extKey}|${this.format}|${this.depth ? 1 : 0}|${this.mrt ? 1 : 0}|${this.samples}`;
    let pipeline = this.pipelines.get(pipeKey);
    if (pipeline) return pipeline;

    let mod = this.modules.get(extKey);
    if (!mod) {
      mod = this.device.createShaderModule({
        label: extKey ? `ure.wgsl.strands:${extKey}` : 'ure.wgsl.strands',
        code: patchWgslStrandShader(WGSL_SURFACE_STRAND_SHADER, extKey ? ext : null),
      });
      this.modules.set(extKey, mod);
    }

    pipeline = this.device.createRenderPipeline({
      layout: 'auto',
      vertex: {
        module: mod,
        entryPoint: 'vs_strand',
        buffers: [
          {
            arrayStride: STRAND_STRIDE_BYTES,
            stepMode: 'instance',
            attributes: [
              { shaderLocation: 0, offset: 0, format: 'float32x4' },
              { shaderLocation: 1, offset: 16, format: 'float32x4' },
              { shaderLocation: 2, offset: 32, format: 'float32x4' },
            ],
          },
        ],
      },
      fragment: {
        module: mod,
        entryPoint: this.mrt ? 'fs_strand_mrt' : 'fs_strand',
        targets: [{ format: this.format }, ...(this.mrt ? [{ format: 'rgba16float' }] : [])],
      },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      ...(this.depth
        ? {
            depthStencil: {
              format: 'depth24plus',
              depthWriteEnabled: true,
              depthCompare: 'less',
            },
          }
        : {}),
      ...(this.samples > 1 ? { multisample: { count: this.samples } } : {}),
    });
    this.pipelines.set(pipeKey, pipeline);
    return pipeline;
  }

  private packUniforms(cmd: DrawSurfaceStrandsCommand, hasShadow: boolean): void {
    const d = this.uniformData;
    const { batch, activeCount, camera, environment: env, lightViewProjection, csm } = cmd;
    d.fill(0);
    // vp [0..15]
    d.set(camera.viewProjectionMatrix.elements, 0);
    // lightVP [16..79]
    const cCount =
      hasShadow && csm && csm.cascadeCount > 1 ? Math.min(4, csm.cascadeCount) : hasShadow ? 1 : 0;
    if (cCount > 1 && csm) {
      for (let i = 0; i < cCount; i++) {
        d.set(csm.matrices.subarray(i * 16, i * 16 + 16), 16 + i * 16);
      }
    } else if (hasShadow && lightViewProjection) {
      d.set(lightViewProjection.elements, 16);
    }
    // camera [80..83]
    d[80] = camera.worldPosition.x;
    d[81] = camera.worldPosition.y;
    d[82] = camera.worldPosition.z;
    d[83] = camera.far;
    // sun [84..87], light [88..91]
    d[84] = env.sun.direction.x;
    d[85] = env.sun.direction.y;
    d[86] = env.sun.direction.z;
    d[88] = env.sun.color.r;
    d[89] = env.sun.color.g;
    d[90] = env.sun.color.b;
    d[91] = env.sun.intensity;
    // sky [92..95], ground [96..99]
    d[92] = env.ambient.skyColor.r;
    d[93] = env.ambient.skyColor.g;
    d[94] = env.ambient.skyColor.b;
    d[95] = env.ambient.intensity;
    d[96] = env.ambient.groundColor.r;
    d[97] = env.ambient.groundColor.g;
    d[98] = env.ambient.groundColor.b;
    d[99] = 1;
    // encoding [100..103]
    d[100] = cmd.applyOutputEncoding ? toneMappingModeToInt(env.postProcess.toneMapping) : -1;
    d[101] = env.postProcess.exposure;
    d[102] = env.postProcess.gamma;
    d[103] = 0;
    // shadow [104..107], splits [108..111], viewRow [112..115]
    d[104] = cCount;
    d[105] = env.shadows.bias;
    d[106] = env.shadows.normalBias;
    d[107] = env.shadows.pcfEnabled ? 1 : 0;
    if (cCount > 1 && csm) {
      d.set(csm.splitDepths, 108);
      const ve = camera.viewMatrix.elements;
      d[112] = ve[2] ?? 0;
      d[113] = ve[6] ?? 0;
      d[114] = ve[10] ?? -1;
      d[115] = ve[14] ?? 0;
    }
    // strandParams [116..119]
    const projY = Math.max(1e-4, Math.abs(camera.projectionMatrix.elements[5] ?? 1));
    d[116] = 2 / (projY * Math.max(1, cmd.viewportPhysicalHeight));
    d[117] = Math.max(0, batch.minPixelWidth ?? 1.15);
    d[118] = batch.rootOcclusion ?? 0.45;
    d[119] = batch.tipBrightness ?? 1.0;
    // backlit [120..123]
    const back = batch.backlitColor ?? { r: 0.85, g: 1.0, b: 0.65, a: 1 };
    d[120] = back.r;
    d[121] = back.g;
    d[122] = back.b;
    d[123] = batch.backlitStrength ?? 0.55;
    // lodMeta [124..127]
    d[124] = activeCount;
    d[125] = batch.instanceCount;
    d[126] = batch.roughness ?? 0.86;
    d[127] = hasShadow ? 1 : 0;
    // extraDirMeta [128..131], extraDirDirs [132..147], extraDirColors [148..163]
    const extra = env.directionalLights ?? [];
    const extraCount = Math.min(MAX_EXTRA_DIRS, extra.length);
    d[128] = extraCount;
    d[129] = env.shadows.csmBlendFraction ?? 0.14;
    for (let i = 0; i < extraCount; i++) {
      const l = extra[i];
      if (!l) continue;
      d[132 + i * 4] = l.direction.x;
      d[133 + i * 4] = l.direction.y;
      d[134 + i * 4] = l.direction.z;
      d[148 + i * 4] = l.color.r * l.intensity;
      d[149 + i * 4] = l.color.g * l.intensity;
      d[150 + i * 4] = l.color.b * l.intensity;
    }
    // ext [164..195]
    const src = batch.shaderExtension?.uniforms;
    if (src) {
      const n = Math.min(src.length, 32);
      for (let i = 0; i < n; i++) d[164 + i] = src[i] ?? 0;
    }
  }
}
