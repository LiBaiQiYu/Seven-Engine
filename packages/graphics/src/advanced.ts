/**
 * `@ure/graphics/advanced` — Full-pipeline rendering, material customization, frame capture,
 * and async asset building facade without bloating the lightweight Core `@ure/graphics` entry (ADR-0120).
 */

export {
  CLIPPING_UNIFORM_FLOATS,
  type ClippingPlane,
  type CreateGraphicsSessionOptions,
  ForwardRenderer,
  type FrameCaptureOptions,
  type FrameCaptureRegion,
  type FrameCaptureResult,
  type FrameRenderStats,
  GraphicsSession,
  type GraphicsFrameInput,
  MAX_CLIPPING_PLANES,
  Material,
  type MaterialOptions,
  type MaterialShaderExtension,
  type MaterialShaderExtensionOptions,
  type PostProcessConfig,
  type PostProcessOverlayInput,
  type PrewarmResult,
  type PrewarmSceneInput,
  type RenderEnvironment,
  type RenderPass,
  type RenderPassContext,
  type RenderSubmissionItem,
  SceneOverlayRenderPass,
  SubmissionOverrideBuilder,
  applyMaterialOverrides,
  cloneClippingPlanes,
  cloneShaderExtension,
  createClippingPlane,
  createDefaultEnvironment,
  createDefaultPostProcessConfig,
  createGraphicsSession,
  createShaderExtension,
  setClippingPlaneFromNormalAndPoint,
} from '@ure/renderer-core';

export { createWebGL2GraphicsBackend, webgl2BackendCandidate } from '@ure/renderer-webgl2';
export { openWebGPUGraphicsBackend, webgpuBackendCandidate } from '@ure/renderer-webgpu';
export {
  type DrawSurfaceStrandsCommand,
  SURFACE_STRAND_FLOATS,
  type SurfaceStrandBatch,
  computeSurfaceStrandLodCount,
  packSurfaceStrand,
} from '@ure/renderer-core';
export {
  MeshSurfaceSampler,
  type MeshSurfaceSamplerOptions,
  type SurfacePixelBuffer,
  type SurfacePixelSampleOptions,
  type SurfaceSample,
  countMeshLineSegments,
  createSurfaceSample,
  createWireframeMesh,
  samplePixelBuffer,
} from '@ure/geometry';
export {
  ASSET_WORKER_TASKS,
  type AssetAbortSignal,
  type AssetWorkerParseOptions,
  AssetManager,
  AsyncAssetParser,
  buildGltfResources,
  collectGltfTransferables,
  collectKtx2Transferables,
  createAssetWorkerMessageHandler,
  registerAssetWorkerHandlers,
  toGltfMaterialOptions,
} from '@ure/assets';
export {
  type BuildGlbResourcesOptions,
  buildGlbResources,
  createBrowserGltfImageDecoder,
  loadGlbResources,
} from './gltf';
export {
  type FloatingTextSpawn,
  type HudCanvas2DContext,
  type ProjectedFloatingText,
  type ProjectedWorldBar,
  type WorldBarInput,
  WorldHudController,
  type WorldHudOptions,
  drawWorldHudToCanvas2D,
} from './world-hud';
export {
  DEFAULT_MINIMAP_FOG_PALETTE,
  type MinimapBounds,
  type MinimapDrawOptions,
  type MinimapFogGrid,
  type MinimapFogPalette,
  type MinimapMarker,
  type MinimapPoint2D,
  drawMinimapToCanvas2D,
  minimapToWorld,
  projectCameraFrustumFootprint,
  rasterizeMinimapFog,
  worldToMinimap,
} from './minimap';
export {
  type CreateSurfaceFuzzOptions,
  type SurfaceFuzzStrandParams,
  createSurfaceFuzz,
} from './surface-fuzz';
