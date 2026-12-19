export {
  GPU_BUFFER_USAGE,
  GPU_TEXTURE_USAGE,
  type GpuBufferLike,
  type GpuCanvasContextLike,
  type GpuCommandBufferLike,
  type GpuCommandEncoderLike,
  type GpuDeviceLike,
  type GpuQueueLike,
  type GpuRenderPassEncoderLike,
  type GpuShaderModuleLike,
  type GpuTextureLike,
  type GpuTextureViewLike,
  type WebGPUSupportReport,
  type WebGpuPostSceneHook,
  probeWebGPUSupport,
} from './gpu-types';
export { WGSL_DEBUG_LINE_SHADER, WGSL_PBR_SHADER, WGSL_SHADOW_DEPTH_SHADER } from './wgsl-shaders';
export { WebGPUBackend, type WebGPUBackendOptions } from './webgpu-backend';
export { WebGPUCoreBackend, type WebGPUCoreBackendOptions } from './webgpu-core-backend';
export { openWebGpuSession } from './browser-session';
export { openWebGPUCoreGraphicsBackend, webgpuCoreBackendCandidate } from './core-standalone';
export {
  type OpenWebGPUGraphicsBackendOptions,
  type WebGPUGraphicsCanvasLike,
  openWebGPUGraphicsBackend,
  webgpuBackendCandidate,
} from './standalone';
export { WebGPUBackendModule } from './webgpu-module';
export {
  type AutoBakeHdrEnvironmentOptions,
  type AutoBakeHdrResult,
  WGSL_COMPUTE_BRDF_LUT,
  WGSL_COMPUTE_IBL_PREFILTER,
  bakeHdrEnvironmentAuto,
  bakeHdrEnvironmentWebGPU,
  supportsWebGpuComputeBake,
} from './compute-ibl-baker';
export {
  COMPUTE_PARTICLE_BYTES,
  COMPUTE_PARTICLE_FLOATS,
  COMPUTE_PARTICLE_WORKGROUP_SIZE,
  type ComputeAttractor,
  type ComputeMat4Like,
  type ComputeParticleStepParams,
  type ComputeParticleSystemOptions,
  type ComputeVec3Like,
  GpuComputeParticleSystem,
  MAX_COMPUTE_ATTRACTORS,
  WGSL_COMPUTE_PARTICLES,
  WGSL_COMPUTE_PARTICLE_RENDER,
  buildDefaultComputeParticles,
  supportsWebGpuComputeParticles,
} from './compute-particles';
