import type { RenderPipelineState, TextureHandle } from '@ure/renderer-core/contract';
import type { CoreDrawPrimitiveCommand, CorePostProcessConfig } from '@ure/renderer-core/session';
import {
  GPU_BUFFER_USAGE,
  type GpuBufferLike,
  type GpuCommandEncoderLike,
  type GpuDeviceLike,
  type GpuRenderPassEncoderLike,
  type GpuTextureViewLike,
} from './gpu-types';
import {
  CORE_UNIFORM_FLOATS,
  type CoreGpuFallbackResources,
  type WebGpuCorePipelineCache,
  createCorePbrBindGroup,
  packCoreDrawUniforms,
} from './webgpu-core-pipelines';
import type { WebGpuFramebufferRecord, WebGpuResourceStore } from './webgpu-resources';

/** Encode one Core PBR/Unlit draw with MSAA/polygonOffset/alphaToCoverage support (ADR-0102). */
export function drawCoreWebGpuPrimitive(
  device: GpuDeviceLike,
  pass: GpuRenderPassEncoderLike,
  store: WebGpuResourceStore,
  pipelines: WebGpuCorePipelineCache,
  fallbacks: CoreGpuFallbackResources,
  cmd: CoreDrawPrimitiveCommand,
  targetFmt: string,
  samples: 1 | 4,
  activeState: RenderPipelineState,
  uniformData: Float32Array,
  uBuf: GpuBufferLike,
): void {
  const prim = store.meshes.get(cmd.mesh.id)?.primitives[cmd.primitiveIndex];
  if (!prim?.layout) return;
  const pipeline = pipelines.getPbr(device, prim.layout, targetFmt, activeState, samples);
  const mat = cmd.material;
  const getTex = (h: TextureHandle | null | undefined) =>
    h ? store.textures.get(h.id) : undefined;
  const baseTex = getTex(mat.baseColorTexture);
  const normTex = getTex(mat.normalTexture);
  const mrTex = getTex(mat.metallicRoughnessTexture);
  const aoTex = getTex(mat.occlusionTexture);
  const emTex = getTex(mat.emissiveTexture);
  const smRec = cmd.shadowMap ? store.shadowMaps.get(cmd.shadowMap.id) : undefined;
  const useShadow = Boolean(smRec && mat.receiveShadow && cmd.environment.shadows.enabled);
  const envCube = cmd.environment.ambient.envMap
    ? store.cubemaps.get(cmd.environment.ambient.envMap.id)
    : undefined;
  const brdfTex = getTex(cmd.environment.ambient.brdfLut);
  packCoreDrawUniforms(uniformData, cmd, {
    base: Boolean(baseTex),
    norm: Boolean(normTex),
    mr: Boolean(mrTex),
    ao: Boolean(aoTex),
    em: Boolean(emTex),
    shadow: useShadow,
    env: Boolean(envCube && brdfTex),
    envMaxMip: envCube ? Math.max(0, envCube.mipLevels - 1) : 0,
  });
  device.queue.writeBuffer(uBuf, 0, uniformData, 0, CORE_UNIFORM_FLOATS);
  const bg = createCorePbrBindGroup(device, pipeline, uBuf, fallbacks, {
    base: baseTex?.view,
    norm: normTex?.view,
    mr: mrTex?.view,
    ao: aoTex?.view,
    em: emTex?.view,
    shadow: smRec?.view,
    envCube,
    brdfLut: brdfTex?.view,
  });
  pass.setPipeline(pipeline);
  pass.setBindGroup(0, bg);
  store.drawPrimitive(pass, cmd.mesh.id, cmd.primitiveIndex);
}

/** Encode the Core fullscreen tone-mapping / IEC sRGB post-process pass. */
export function drawCoreWebGpuPost(
  device: GpuDeviceLike,
  encoder: GpuCommandEncoderLike,
  pipelines: WebGpuCorePipelineCache,
  fallbacks: CoreGpuFallbackResources,
  src: WebGpuFramebufferRecord,
  outView: GpuTextureViewLike,
  format: string,
  config: CorePostProcessConfig,
  postData: Float32Array,
  existingBuf: GpuBufferLike | null,
): GpuBufferLike {
  const pipeline = pipelines.getPost(device, format);
  postData[0] = config.toneMapping === 'reinhard' ? 1 : config.toneMapping === 'aces' ? 2 : 0;
  postData[1] = config.exposure;
  postData[2] = config.gamma;
  postData[3] = 0;
  const buf =
    existingBuf ??
    device.createBuffer({
      size: 16,
      usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
    });
  device.queue.writeBuffer(buf, 0, postData);
  const bg = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: buf } },
      { binding: 1, resource: fallbacks.sampler },
      { binding: 2, resource: src.colorView },
    ],
  });
  const postPass = encoder.beginRenderPass({
    colorAttachments: [
      {
        view: outView,
        loadOp: 'clear',
        storeOp: 'store',
        clearValue: { r: 0, g: 0, b: 0, a: 1 },
      },
    ],
  });
  postPass.setPipeline(pipeline);
  postPass.setBindGroup(0, bg);
  postPass.draw(3);
  postPass.end();
  return buf;
}
