export {
  BILLBOARD_INSTANCE_FLOATS,
  DEBUG_LINE_FLOATS,
  type DebugLinesBatch,
  type DebugViewMode,
  type FramebufferDesc,
  type FramebufferHandle,
  type GpuMeshDesc,
  type GpuPrimitiveDesc,
  type GpuVertexAttribute,
  type InstancedBillboardBatch,
  MAX_GPU_SKIN_JOINTS,
  type MeshHandle,
  type PostProcessConfig,
  type ShadowMapHandle,
  type TextureDesc,
  type TextureFilter,
  type TextureFormat,
  type TextureHandle,
  type TextureWrap,
  type ToneMappingMode,
  meshToGpuMeshDesc,
} from './handles';

export {
  type AlphaMode,
  type ClearOptions,
  type CullMode,
  DEFAULT_CLEAR_OPTIONS,
  type DepthCompare,
  type RenderPipelineState,
  pipelineStatesEqual,
} from './pipeline-state';

export { Material, type MaterialOptions, type MaterialShadingModel } from './material';

export {
  type AmbientLightData,
  type DirectionalLightData,
  type IShadowProjectionStrategy,
  MAX_FORWARD_POINT_LIGHTS,
  type PointLightData,
  type RenderEnvironment,
  type ShadowCascadeSlice,
  type ShadowConfig,
  type ShadowTechnique,
  type SkyConfig,
  computeDirectionalShadowMatrix,
  computeShadowCascadeSplits,
  createDefaultEnvironment,
  createDefaultPostProcessConfig,
  createDefaultSkyConfig,
  createPointLight,
} from './lighting';

export {
  type DrawDebugLinesCommand,
  type DrawInstancedBillboardsCommand,
  type DrawPrimitiveCommand,
  type DrawShadowCasterCommand,
  type DrawSkyCommand,
  type FrameRenderStats,
  type IRenderBackend,
  RENDER_BACKEND_TOKEN,
  type RenderCameraView,
  createEmptyFrameStats,
} from './render-backend';

export { type QueuedRenderItem, RenderQueue, type RenderSubmissionItem } from './render-queue';

export {
  DebugRenderPass,
  OpaqueRenderPass,
  ParticleRenderPass,
  PostProcessRenderPass,
  type RenderPass,
  type RenderPassContext,
  ShadowRenderPass,
  SkyRenderPass,
  TransparentRenderPass,
} from './render-pass';

export { createBevelNormalMapDesc, createCheckerTextureDesc } from './procedural-textures';
export { ForwardRenderer, RENDERER_TOKEN } from './renderer';
export { MockRenderBackend, type RecordedDrawCall } from './mock-backend';
export { RendererModule } from './renderer-module';
