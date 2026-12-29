import type { RenderPipelineState } from '@ure/renderer-core/contract';
import type { CoreDrawPrimitiveCommand } from '@ure/renderer-core/session';
import {
  GPU_TEXTURE_USAGE,
  type GpuBufferLike,
  type GpuDeviceLike,
  type GpuShaderModuleLike,
  type GpuTextureLike,
  type GpuTextureViewLike,
} from './gpu-types';
import { type MeshCubemap, createFallbackCubemap } from './mesh-cubemap';
import type { meshLayout } from './mesh-pipeline';
import { WGSL_CORE_PBR_SHADER, WGSL_CORE_POST_SHADER, WGSL_CORE_SHADOW_SHADER } from './wgsl-core';

export interface CoreGpuFallbackResources {
  readonly sampler: object;
  readonly colorTex: GpuTextureLike;
  readonly colorView: GpuTextureViewLike;
  readonly depthTex: GpuTextureLike;
  readonly depthView: GpuTextureViewLike;
  readonly cube: MeshCubemap;
}

export function createCoreGpuFallbacks(device: GpuDeviceLike): CoreGpuFallbackResources {
  const sampler = device.createSampler({
    magFilter: 'linear',
    minFilter: 'linear',
    addressModeU: 'clamp-to-edge',
    addressModeV: 'clamp-to-edge',
  });
  const colorTex = device.createTexture({
    size: { width: 1, height: 1 },
    format: 'rgba8unorm',
    usage: GPU_TEXTURE_USAGE.TEXTURE_BINDING | GPU_TEXTURE_USAGE.COPY_DST,
  });
  device.queue.writeTexture(
    { texture: colorTex },
    new Uint8Array([255, 255, 255, 255]),
    { bytesPerRow: 4 },
    { width: 1, height: 1 },
  );
  const depthTex = device.createTexture({
    size: { width: 1, height: 1 },
    format: 'depth24plus',
    usage: GPU_TEXTURE_USAGE.TEXTURE_BINDING | GPU_TEXTURE_USAGE.RENDER_ATTACHMENT,
  });
  return {
    sampler,
    colorTex,
    colorView: colorTex.createView(),
    depthTex,
    depthView: depthTex.createView(),
    cube: createFallbackCubemap(device),
  };
}

export const CORE_UNIFORM_FLOATS = 148;
export const SHADOW_UNIFORM_FLOATS = 32;
const IDENTITY_MAT4 = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

export type CorePipelineObj = ReturnType<GpuDeviceLike['createRenderPipeline']>;
type MeshLayout = NonNullable<ReturnType<typeof meshLayout>>;

export function packCoreDrawUniforms(
  out: Float32Array,
  cmd: CoreDrawPrimitiveCommand,
  flags: {
    base: boolean;
    norm: boolean;
    mr: boolean;
    ao: boolean;
    em: boolean;
    shadow: boolean;
    env: boolean;
    envMaxMip: number;
  },
): void {
  const mat = cmd.material;
  const env = cmd.environment;
  out.set(cmd.modelMatrix.elements, 0);
  out.set(cmd.camera.viewProjectionMatrix.elements, 16);
  out.set(cmd.lightViewProjection ? cmd.lightViewProjection.elements : IDENTITY_MAT4, 32);
  const ne = cmd.normalMatrix.elements;
  out[48] = ne[0] ?? 1;
  out[49] = ne[1] ?? 0;
  out[50] = ne[2] ?? 0;
  out[51] = 0;
  out[52] = ne[3] ?? 0;
  out[53] = ne[4] ?? 1;
  out[54] = ne[5] ?? 0;
  out[55] = 0;
  out[56] = ne[6] ?? 0;
  out[57] = ne[7] ?? 0;
  out[58] = ne[8] ?? 1;
  out[59] = 0;
  out[60] = mat.baseColor.r;
  out[61] = mat.baseColor.g;
  out[62] = mat.baseColor.b;
  out[63] = mat.baseColor.a;
  out[64] = mat.emissive.r;
  out[65] = mat.emissive.g;
  out[66] = mat.emissive.b;
  out[67] = mat.alphaMode === 'mask' ? mat.alphaCutoff : 0;
  out[68] = mat.metallic;
  out[69] = mat.roughness;
  out[70] = mat.normalScale;
  out[71] = mat.occlusionStrength;
  out[72] = cmd.camera.worldPosition.x;
  out[73] = cmd.camera.worldPosition.y;
  out[74] = cmd.camera.worldPosition.z;
  out[75] = env.shadows.normalBias;
  out[76] = env.sun.direction.x;
  out[77] = env.sun.direction.y;
  out[78] = env.sun.direction.z;
  out[79] = env.sun.intensity;
  out[80] = env.sun.color.r;
  out[81] = env.sun.color.g;
  out[82] = env.sun.color.b;
  out[83] = env.shadows.bias;
  out[84] = env.ambient.skyColor.r;
  out[85] = env.ambient.skyColor.g;
  out[86] = env.ambient.skyColor.b;
  out[87] = env.ambient.intensity;
  out[88] = env.ambient.groundColor.r;
  out[89] = env.ambient.groundColor.g;
  out[90] = env.ambient.groundColor.b;
  out[91] = env.ambient.iblIntensity;
  out[92] = flags.base ? 1 : 0;
  out[93] = flags.norm ? 1 : 0;
  out[94] = flags.mr ? 1 : 0;
  out[95] = flags.ao ? 1 : 0;
  out[96] = mat.shadingModel === 'unlit' ? 1 : 0;
  out[97] = flags.em ? 1 : 0;
  out[98] = flags.shadow ? 1 : 0;
  out[99] = env.shadows.pcfEnabled ? 1 : 0;
  out[100] = cmd.applyOutputEncoding ? 1 : 0;
  out[101] =
    env.postProcess.toneMapping === 'reinhard' ? 1 : env.postProcess.toneMapping === 'aces' ? 2 : 0;
  out[102] = env.postProcess.exposure;
  out[103] = env.postProcess.gamma;
  out[104] = flags.env ? 1 : 0;
  out[105] = flags.envMaxMip;
  out[106] = env.ambient.envRotation ?? 0;
  out[107] = env.ambient.multiScatterEnabled !== false ? 1 : 0;
  const sh = env.ambient.irradianceSh;
  const hasSh = Boolean(sh && sh.length >= 27);
  for (let k = 0; k < 9; k++) {
    const o = 108 + k * 4;
    out[o] = hasSh ? (sh?.[k * 3] ?? 0) : 0;
    out[o + 1] = hasSh ? (sh?.[k * 3 + 1] ?? 0) : 0;
    out[o + 2] = hasSh ? (sh?.[k * 3 + 2] ?? 0) : 0;
    out[o + 3] = k === 0 && hasSh ? 1 : 0;
  }
  out[144] = mat.uvScale[0];
  out[145] = mat.uvScale[1];
  out[146] = mat.uvOffset[0];
  out[147] = mat.uvOffset[1];
}

export function createCorePbrBindGroup(
  device: GpuDeviceLike,
  pipeline: CorePipelineObj,
  uBuf: GpuBufferLike,
  fb: CoreGpuFallbackResources,
  views: {
    base?: GpuTextureViewLike | undefined;
    norm?: GpuTextureViewLike | undefined;
    mr?: GpuTextureViewLike | undefined;
    ao?: GpuTextureViewLike | undefined;
    em?: GpuTextureViewLike | undefined;
    shadow?: GpuTextureViewLike | undefined;
    envCube?: MeshCubemap | undefined;
    brdfLut?: GpuTextureViewLike | undefined;
  },
): object {
  const cube = views.envCube ?? fb.cube;
  return device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: uBuf } },
      { binding: 1, resource: fb.sampler },
      { binding: 2, resource: views.base ?? fb.colorView },
      { binding: 3, resource: views.norm ?? fb.colorView },
      { binding: 4, resource: views.mr ?? fb.colorView },
      { binding: 5, resource: views.ao ?? fb.colorView },
      { binding: 6, resource: views.em ?? fb.colorView },
      { binding: 7, resource: views.shadow ?? fb.depthView },
      { binding: 8, resource: cube.view },
      { binding: 9, resource: cube.sampler },
      { binding: 10, resource: views.brdfLut ?? fb.colorView },
    ],
  });
}

/** Lazy shader module and render pipeline cache for `WebGPUCoreBackend` (ADR-0091). */
export class WebGpuCorePipelineCache {
  private pbrModule: GpuShaderModuleLike | null = null;
  private shadowModule: GpuShaderModuleLike | null = null;
  private postModule: GpuShaderModuleLike | null = null;
  private readonly pbrPipelines = new Map<string, CorePipelineObj>();
  private readonly shadowPipelines = new Map<string, CorePipelineObj>();
  private postPipeline: CorePipelineObj | null = null;

  public get compiledModuleCount(): number {
    return (this.pbrModule ? 1 : 0) + (this.shadowModule ? 1 : 0) + (this.postModule ? 1 : 0);
  }

  public getPbr(
    device: GpuDeviceLike,
    layout: MeshLayout,
    colorFormat: string,
    state: RenderPipelineState,
    samples: 1 | 4 = 1,
  ): CorePipelineObj {
    const st = layout.static;
    const poF = state.polygonOffsetFactor ?? 0;
    const poU = Math.round(state.polygonOffsetUnits ?? 0);
    const a2c = samples > 1 && Boolean(state.alphaToCoverage);
    const key = `${st.key}|${colorFormat}|${state.cullMode}|${state.depthTest}|${state.depthWrite}|${state.depthCompare}|${state.blend}|${state.blendMode ?? 'alpha'}|${poF}|${poU}|${samples}|${a2c ? 1 : 0}`;
    const cached = this.pbrPipelines.get(key);
    if (cached) return cached;
    this.pbrModule ??= device.createShaderModule({
      label: 'ure.wgsl.core.pbr',
      code: WGSL_CORE_PBR_SHADER,
    });
    const blend = !state.blend
      ? undefined
      : state.blendMode === 'additive'
        ? {
            color: { srcFactor: 'src-alpha' as const, dstFactor: 'one' as const },
            alpha: { srcFactor: 'one' as const, dstFactor: 'one' as const },
          }
        : state.blendMode === 'premultiplied'
          ? {
              color: { srcFactor: 'one' as const, dstFactor: 'one-minus-src-alpha' as const },
              alpha: { srcFactor: 'one' as const, dstFactor: 'one-minus-src-alpha' as const },
            }
          : {
              color: { srcFactor: 'src-alpha' as const, dstFactor: 'one-minus-src-alpha' as const },
              alpha: { srcFactor: 'one' as const, dstFactor: 'one-minus-src-alpha' as const },
            };
    const depthCompare = !state.depthTest
      ? 'always'
      : state.depthCompare === 'lequal'
        ? 'less-equal'
        : state.depthCompare;
    const pipe = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: this.pbrModule, entryPoint: 'vs_main', buffers: st.buffers },
      fragment: {
        module: this.pbrModule,
        entryPoint: 'fs_main',
        targets: [{ format: colorFormat, ...(blend ? { blend } : {}) }],
      },
      primitive: { ...st.raster, cullMode: state.cullMode },
      depthStencil: {
        format: 'depth24plus',
        depthWriteEnabled: state.depthWrite,
        depthCompare,
        ...(poF !== 0 || poU !== 0 ? { depthBias: poU, depthBiasSlopeScale: poF } : {}),
      },
      ...(samples > 1
        ? { multisample: { count: samples, ...(a2c ? { alphaToCoverageEnabled: true } : {}) } }
        : {}),
    });
    this.pbrPipelines.set(key, pipe);
    return pipe;
  }

  public getShadow(device: GpuDeviceLike, layout: MeshLayout): CorePipelineObj {
    const st = layout.static;
    const cached = this.shadowPipelines.get(st.key);
    if (cached) return cached;
    this.shadowModule ??= device.createShaderModule({
      label: 'ure.wgsl.core.shadow',
      code: WGSL_CORE_SHADOW_SHADER,
    });
    const pipe = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: this.shadowModule, entryPoint: 'vs_shadow', buffers: st.buffers },
      primitive: { ...st.raster, cullMode: 'back' },
      depthStencil: {
        format: 'depth24plus',
        depthWriteEnabled: true,
        depthCompare: 'less',
        depthBias: 2,
        depthBiasSlopeScale: 1.5,
      },
    });
    this.shadowPipelines.set(st.key, pipe);
    return pipe;
  }

  public getPost(device: GpuDeviceLike, colorFormat: string): CorePipelineObj {
    if (this.postPipeline) return this.postPipeline;
    this.postModule ??= device.createShaderModule({
      label: 'ure.wgsl.core.post',
      code: WGSL_CORE_POST_SHADER,
    });
    this.postPipeline = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: this.postModule, entryPoint: 'vs_post', buffers: [] },
      fragment: {
        module: this.postModule,
        entryPoint: 'fs_post',
        targets: [{ format: colorFormat }],
      },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
    });
    return this.postPipeline;
  }

  public clear(): void {
    this.pbrModule = null;
    this.shadowModule = null;
    this.postModule = null;
    this.pbrPipelines.clear();
    this.shadowPipelines.clear();
    this.postPipeline = null;
  }
}
