import type { FrameEncoder } from './frame-encoder';
import { BindGroupCache, type Group1Kind, type WebGpuPipelineLayouts } from './mesh-layouts';
import type { PassTimer } from './pass-timer';
import { DynamicUniformRing } from './uniform-ring';
import type { VertexStreams } from './vertex-streams';
import {
  type BackendPrewarmMeshEntry,
  type DrawInstancedShadowCommand,
  type DrawShadowCasterCommand,
  type ShadowMapHandle,
} from '@ure/renderer-core/contract';
import {
  CLIPPING_UNIFORM_FLOATS,
  SHADER_EXT_UNIFORM_FLOATS,
  type MaterialShaderExtension,
  packClippingPlanes,
} from '@ure/renderer-core/material';
import type { RenderEnvironment, ShadowViewportRect } from '@ure/renderer-core/pipeline';
import {
  FEATHER_UNIFORM_FLOATS,
  getFeatherParams,
  isFeatherMaterial,
  packFeatherUniforms,
} from '@ure/renderer-core/experimental';
import { packFoliageWind, WIND_FLOATS } from './foliage-wind';
import { MeshTexture } from './mesh-texture';
import { packShaderExtUniforms, resolveWgslShadowModule } from './shader-ext-wgsl';
import { WGSL_SHADOW_DEPTH_SHADER } from './wgsl-shaders';
import { bindShadowGroupAndUpload, type ShadowSlot } from './shadow-bind';
import {
  compilePipelineAsync,
  type GpuDeviceLike,
  type GpuCommandEncoderLike,
  type GpuRenderPassEncoderLike,
  type GpuShaderModuleLike,
} from './gpu-types';
import type { MeshVariantLayout, Pipeline } from './mesh-pipeline';
import type { WebGpuResourceStore } from './webgpu-resources';

export class ShadowPass {
  private readonly variants: Map<string, Pipeline>[] = [];
  private readonly extModules = new Map<string, GpuShaderModuleLike>();
  private readonly inFlight = new Map<string, Promise<Pipeline>>();
  private readonly slots: ShadowSlot[] = [];
  private readonly shadowRing: DynamicUniformRing | null;
  private readonly maskRing: DynamicUniformRing | null;
  private readonly bgCache = new BindGroupCache();
  private readonly dynOne = [0];
  private readonly dynTwo = [0, 0];
  private lastPipeline: Pipeline | null = null;
  private readonly zeroClipMeta = new Float32Array(4);
  private static readonly BASE_FLOATS = 36;
  private static readonly FEATHER_OFFSET = 36 + WIND_FLOATS;
  private static readonly TOTAL_FLOATS = 36 + WIND_FLOATS + FEATHER_UNIFORM_FLOATS;
  private static readonly EXT_OFFSET = ShadowPass.TOTAL_FLOATS;
  private static readonly EXT_TOTAL_FLOATS = ShadowPass.TOTAL_FLOATS + SHADER_EXT_UNIFORM_FLOATS;
  private static readonly CLIP_OFFSET = ShadowPass.EXT_TOTAL_FLOATS;
  private static readonly CLIP_TOTAL_FLOATS = ShadowPass.CLIP_OFFSET + CLIPPING_UNIFORM_FLOATS;
  private readonly uniformData = new Float32Array(ShadowPass.CLIP_TOTAL_FLOATS);
  private readonly windScratch = this.uniformData.subarray(
    ShadowPass.BASE_FLOATS,
    ShadowPass.FEATHER_OFFSET,
  );
  private readonly scratch = this.uniformData.subarray(0, ShadowPass.BASE_FLOATS);
  private readonly maskScratch = new Float32Array(8);
  private fallback: MeshTexture | null = null;
  private cursor = 0;
  private encoder: GpuCommandEncoderLike | null = null;
  private pass: GpuRenderPassEncoderLike | null = null;
  public constructor(
    private readonly device: GpuDeviceLike,
    private readonly shader: GpuShaderModuleLike,
    private readonly store: WebGpuResourceStore,
    private readonly streams: VertexStreams,
    private readonly timer: PassTimer | null = null,
    private readonly frameEncoder: FrameEncoder | null = null,
    private readonly layouts: WebGpuPipelineLayouts | null = null,
  ) {
    this.shadowRing = layouts?.supported
      ? new DynamicUniformRing(device, ShadowPass.CLIP_TOTAL_FLOATS * 4, 512, 'ure.shadow-uniforms')
      : null;
    this.maskRing = layouts?.supported
      ? new DynamicUniformRing(device, 8 * 4, 128, 'ure.shadow-mask-uniforms')
      : null;
  }
  public endFrame(): void {
    this.shadowRing?.endFrame();
    this.maskRing?.endFrame();
    this.cursor = 0;
    this.lastPipeline = null;
  }
  private fallbackWhite(): MeshTexture {
    return (this.fallback ??= new MeshTexture(this.device, {
      id: 'ure.shadow-white',
      width: 1,
      height: 1,
      data: new Uint8Array([255, 255, 255, 255]),
    }));
  }
  public begin(map: ShadowMapHandle, rect?: ShadowViewportRect) {
    const view = this.store.shadowMaps.get(map.id)?.view;
    if (!view) return;
    if (!this.frameEncoder) this.cursor = 0;
    this.lastPipeline = null;
    if (this.frameEncoder) {
      this.encoder = this.frameEncoder.ensure();
    } else {
      const raw = this.device.createCommandEncoder({ label: 'ure.shadow-pass' });
      this.encoder = this.timer?.wrap('shadow-pass', raw) ?? raw;
    }
    this.pass = this.encoder.beginRenderPass({
      colorAttachments: [],
      depthStencilAttachment: {
        view,
        depthClearValue: 1,
        depthLoadOp: rect?.clear === false ? 'load' : 'clear',
        depthStoreOp: 'store',
      },
    });
    if (rect) this.pass.setViewport?.(rect.x, rect.y, rect.width, rect.height, 0, 1);
  }
  public draw(command: DrawShadowCasterCommand | DrawInstancedShadowCommand): boolean {
    const pass = this.pass;
    if (!pass) return false;
    const batch = 'batch' in command ? command.batch : null;
    if (batch && batch.instanceCount <= 0) return false;
    const source = 'batch' in command ? command.batch : command;
    const mesh = source.mesh,
      primitiveIndex = source.primitiveIndex ?? 0;
    const pose = 'jointMatrices' in command ? command.jointMatrices : null;
    const primitive = this.store.meshes.get(mesh.id)?.primitives[primitiveIndex];
    if (!primitive?.layout) return false;
    const skin = pose && pose.length >= 16 ? primitive.skinBuffer : null;
    const vatTex =
      batch?.vatTexture &&
      batch.animData &&
      batch.animData.length >= batch.instanceCount * 4 &&
      primitive.skinBuffer
        ? (this.store.textures.get(batch.vatTexture.id) ?? null)
        : null;
    const mat = source.material;
    const featherParams = !batch && mat ? getFeatherParams(mat) : null;
    const feather = featherParams !== null;
    const layout = feather
      ? skin
        ? primitive.layout.featherSkinned
        : primitive.layout.feather
      : vatTex
        ? primitive.layout.instancedVat
        : batch
          ? primitive.layout.instanced
          : skin
            ? primitive.layout.skinned
            : primitive.layout.static;
    const dissolve = mat?.dissolve;
    const cut = Boolean(dissolve && dissolve.progress > 0.001);
    const clipped = Boolean(mat?.clippingPlanes?.length && mat.clipShadows !== false);
    const mask = Boolean(mat && mat.alphaMode === 'mask' && mat.alphaCutoff > 0);
    const foliage =
      !feather && packFoliageWind(this.windScratch, command.environment?.wind, mat?.foliageWind);
    if (!foliage) {
      for (let i = ShadowPass.BASE_FLOATS; i < ShadowPass.FEATHER_OFFSET; i++) {
        this.uniformData[i] = 0;
      }
    }
    const doubleSided = mat?.cullMode === 'none';
    const ext = mat?.shaderExtension ?? null;
    const { cache, pipeline } = this.resolveSync(
      layout,
      mask,
      foliage,
      cut || clipped,
      doubleSided,
      ext,
    );
    void cache;
    const baseTex = mask
      ? ((mat?.baseColorTexture ? this.store.textures.get(mat.baseColorTexture.id) : null) ??
        this.fallbackWhite())
      : null;
    this.scratch.set(command.lightViewProjection.elements);
    if ('modelMatrix' in command) this.scratch.set(command.modelMatrix.elements, 16);
    if (cut && dissolve) {
      this.scratch[32] = dissolve.progress;
      this.scratch[33] = dissolve.noiseScale;
    } else if (mask || clipped) {
      this.scratch[32] = 0;
    }
    if (mask && mat) {
      this.maskScratch[0] = mat.uvScale[0];
      this.maskScratch[1] = mat.uvScale[1];
      this.maskScratch[2] = mat.uvOffset[0];
      this.maskScratch[3] = mat.uvOffset[1];
      this.maskScratch[4] = mat.alphaCutoff;
      this.maskScratch[5] = mat.baseColor.a;
    }
    let uploadData: Float32Array = this.scratch;
    let uploadFloats = cut || mask ? ShadowPass.BASE_FLOATS : 32;
    const hasShadowExt = Boolean(ext && ext.affectsShadow !== false && ext.wgsl?.vertexTransform);
    if (featherParams) {
      packFeatherUniforms(this.uniformData, ShadowPass.FEATHER_OFFSET, featherParams);
    }
    if (hasShadowExt) {
      packShaderExtUniforms(this.uniformData, ShadowPass.EXT_OFFSET, ext);
    }
    if (clipped) {
      packClippingPlanes(this.uniformData, ShadowPass.CLIP_OFFSET, mat?.clippingPlanes);
      uploadData = this.uniformData;
      uploadFloats = ShadowPass.CLIP_TOTAL_FLOATS;
    } else if (hasShadowExt) {
      uploadData = this.uniformData;
      uploadFloats = ShadowPass.EXT_TOTAL_FLOATS;
    } else if (feather) {
      uploadData = this.uniformData;
      uploadFloats = ShadowPass.TOTAL_FLOATS;
    } else if (foliage) {
      uploadData = this.uniformData.subarray(0, ShadowPass.FEATHER_OFFSET);
      uploadFloats = ShadowPass.FEATHER_OFFSET;
    }
    const bound = bindShadowGroupAndUpload(
      {
        device: this.device,
        layouts: this.layouts,
        shadowRing: this.shadowRing,
        maskRing: this.maskRing,
        bgCache: this.bgCache,
        slots: this.slots,
        zeroClipMeta: this.zeroClipMeta,
        uniformByteLength: this.uniformData.byteLength,
        maskByteLength: this.maskScratch.byteLength,
        clipOffsetFloats: ShadowPass.CLIP_OFFSET,
      },
      {
        pipeline,
        cursor: this.cursor,
        mask,
        clipped,
        baseTex,
        uploadData,
        uploadFloats,
        maskScratch: this.maskScratch,
      },
      this.dynOne,
      this.dynTwo,
    );
    this.cursor = bound.nextCursor;
    if (pipeline !== this.lastPipeline) {
      pass.setPipeline(pipeline);
      this.lastPipeline = pipeline;
    }
    if (bound.dynOffsets) pass.setBindGroup(0, bound.group, bound.dynOffsets);
    else pass.setBindGroup(0, bound.group);
    if (vatTex && batch && primitive.skinBuffer) {
      this.streams.bindVatInstances(pass, pipeline, batch, primitive.skinBuffer, vatTex.view);
    } else if (batch) this.streams.bindInstances(pass, batch);
    else if (skin && pose) this.streams.bindSkin(pass, pipeline, skin, pose);
    return this.store.drawPrimitive(
      pass,
      mesh.id,
      primitiveIndex,
      batch?.instanceCount ?? 1,
      vatTex ? 4 : batch || skin ? 2 : 1,
    );
  }
  public end() {
    if (!this.encoder || !this.pass) return;
    this.pass.end();
    if (!this.frameEncoder) {
      this.device.queue.submit([this.encoder.finish()]);
      this.cursor = 0;
    }
    this.pass = null;
    this.encoder = null;
    this.lastPipeline = null;
  }
  private prepareVariant(
    layout: MeshVariantLayout,
    mask: boolean,
    foliage: boolean,
    cut: boolean,
    doubleSided: boolean,
    ext?: MaterialShaderExtension | null,
  ) {
    const { module, extKey } = resolveWgslShadowModule(
      this.device,
      this.shader,
      this.extModules,
      WGSL_SHADOW_DEPTH_SHADER,
      ext,
    );
    const cacheKey = extKey ? `${layout.key}|e:${extKey}` : layout.key;
    const variant = (mask ? 8 : 0) | (foliage ? 4 : 0) | (cut ? 2 : 0) | (doubleSided ? 1 : 0);
    const cache = (this.variants[variant] ??= new Map<string, Pipeline>());
    const fragEntry = mask ? 'fs_shadow_mask' : cut ? 'fs_shadow_dissolve' : null;
    const vEntry = mask ? `${layout.shadow}_mask` : (layout.shadow ?? 'vs_shadow');
    const g1: Group1Kind = vEntry.includes('instanced_vat')
      ? 'vat'
      : vEntry.includes('skinned')
        ? 'skin'
        : 'none';
    const pipeLayout = this.layouts?.supported
      ? this.layouts.getShadowPipelineLayout(mask, g1)
      : 'auto';
    const build = () => ({
      layout: pipeLayout,
      vertex: {
        module,
        entryPoint: vEntry,
        buffers: layout.buffers,
        ...(foliage ? { constants: { foliageEnabled: 1 } } : {}),
      },
      ...(fragEntry ? { fragment: { module, entryPoint: fragEntry, targets: [] } } : {}),
      primitive: { ...layout.raster, cullMode: (doubleSided ? 'none' : 'back') as 'none' | 'back' },
      depthStencil: {
        format: 'depth24plus' as const,
        depthWriteEnabled: true,
        depthCompare: 'less' as const,
        ...(layout.raster.topology === 'triangle-list'
          ? { depthBias: 2, depthBiasSlopeScale: 1.5 }
          : {}),
      },
    });
    return {
      variant,
      cache,
      cacheKey,
      fullKey: `${variant}|${cacheKey}`,
      existing: cache.get(cacheKey),
      build,
    };
  }
  private resolveSync(
    layout: MeshVariantLayout,
    mask: boolean,
    foliage: boolean,
    cut: boolean,
    doubleSided: boolean,
    ext?: MaterialShaderExtension | null,
  ): { cache: Map<string, Pipeline>; pipeline: Pipeline } {
    const p = this.prepareVariant(layout, mask, foliage, cut, doubleSided, ext);
    if (p.existing) return { cache: p.cache, pipeline: p.existing };
    const pipeline = this.device.createRenderPipeline(p.build());
    p.cache.set(p.cacheKey, pipeline);
    return { cache: p.cache, pipeline };
  }
  public async prewarmMesh(
    entry: BackendPrewarmMeshEntry,
    environment: RenderEnvironment,
    isStale: () => boolean,
  ): Promise<('cached' | 'compiled')[]> {
    const rec = this.store.meshes.get(entry.mesh.id);
    if (!rec) return [];
    const indices =
      entry.primitiveIndex !== undefined ? [entry.primitiveIndex] : rec.primitives.map((_, i) => i);
    const mat = entry.material;
    const feather = !entry.instanced && isFeatherMaterial(mat);
    const cut =
      Boolean(mat.dissolve && mat.dissolve.progress > 0.001) ||
      Boolean(mat.clippingPlanes?.length && mat.clipShadows !== false);
    const mask = mat.alphaMode === 'mask' && mat.alphaCutoff > 0;
    const foliage = !feather && Boolean(environment.wind.enabled && mat.foliageWind);
    const doubleSided = mat.cullMode === 'none';
    const tasks: Promise<'cached' | 'compiled'>[] = [];
    for (const idx of indices) {
      const prim = rec.primitives[idx];
      if (!prim?.layout) continue;
      const skin = entry.skinned ? prim.skinBuffer : null;
      const layout = feather
        ? skin
          ? prim.layout.featherSkinned
          : prim.layout.feather
        : entry.instanced
          ? prim.layout.instanced
          : skin
            ? prim.layout.skinned
            : prim.layout.static;
      const p = this.prepareVariant(layout, mask, foliage, cut, doubleSided, mat.shaderExtension);
      if (p.existing) {
        tasks.push(Promise.resolve('cached'));
        continue;
      }
      const pending = this.inFlight.get(p.fullKey);
      if (pending) {
        tasks.push(pending.then(() => 'cached'));
        continue;
      }
      const task = compilePipelineAsync(this.device, p.build());
      this.inFlight.set(p.fullKey, task);
      tasks.push(
        task
          .then((pipeline) => {
            if (!isStale() && !p.cache.has(p.cacheKey)) p.cache.set(p.cacheKey, pipeline);
            return 'compiled' as const;
          })
          .finally(() => {
            if (this.inFlight.get(p.fullKey) === task) this.inFlight.delete(p.fullKey);
          }),
      );
    }
    return Promise.all(tasks);
  }
  public dispose() {
    this.shadowRing?.dispose();
    this.maskRing?.dispose();
    this.bgCache.clear();
    for (const slot of this.slots) {
      slot.buffer.destroy();
      slot.maskBuffer?.destroy();
    }
    this.slots.length = 0;
    this.variants.length = 0;
    this.extModules.clear();
    this.fallback?.texture.destroy();
    this.fallback = null;
  }
}
