export {
  BILLBOARD_INSTANCE_FLOATS,
  type BillboardShadingMode,
  type CompressedTextureFormat,
  type CubemapDesc,
  type CubemapFormat,
  type CubemapHandle,
  type CubemapMipLevel,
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
  type PostProcessOverlayInput,
  RIBBON_VERTEX_FLOATS,
  type RefractionConfig,
  type RefractionQuality,
  type RibbonBatch,
  type ShadowMapHandle,
  type TextureColorSpace,
  type TextureDesc,
  type TextureFilter,
  type TextureFormat,
  type TextureHandle,
  type TextureWrap,
  type ToneMappingMode,
  meshToGpuMeshDesc,
} from './handles';
export {
  type ResolvedDofParams,
  evalToneMapAgx,
  evalToneMapNeutral,
  resolvePhysicalDofParams,
  toneMappingModeToInt,
} from './post-grade';
export {
  type FrameCaptureOptions,
  type FrameCaptureRegion,
  type FrameCaptureResult,
  flipRowsRgba8InPlace,
  floatToUnorm8,
  halfFloatToUnorm8,
  normalizeCaptureRegion,
} from './capture-types';

export {
  type AlphaMode,
  type BlendMode,
  type ClearOptions,
  type CullMode,
  DEFAULT_CLEAR_OPTIONS,
  type DepthCompare,
  type RenderPipelineState,
  pipelineStatesEqual,
  resolveTransformPipelineState,
} from './pipeline-state';
export {
  MAX_RECT_AREA_LIGHTS,
  type RectAreaLightData,
  createRectAreaLight,
} from './rect-area-light';

export {
  type DistortionMode,
  Material,
  type MaterialOptions,
  type MaterialShadingModel,
  type RefractionStyle,
  createShadowMaterial,
} from './material';
export {
  type DissolveParams,
  type HologramParams,
  type ParallaxParams,
  type SubsurfaceParams,
  createDissolveParams,
  createHologramParams,
  createParallaxParams,
  createSubsurfaceParams,
} from './surface-fx';
export {
  FEATHER_LIFT_COUNT,
  FEATHER_PALETTE_COUNT,
  FEATHER_SHADOW_FLOATS,
  FEATHER_UNIFORM_FLOATS,
  type FeatherParams,
  cloneFeatherParams,
  createFeatherParams,
  packFeatherUniforms,
} from './feather';
export {
  SHADER_EXT_UNIFORM_FLOATS,
  SHADER_EXT_VEC4_COUNT,
  type MaterialShaderExtension,
  type MaterialShaderExtensionOptions,
  type ShaderLanguageChunks,
  cloneShaderExtension,
  createShaderExtension,
} from './shader-extension';

export {
  MAX_EXTRA_DIRECTIONAL_LIGHTS,
  createDirectionalLight,
  createPointLight,
  createSpotLight,
} from './directional-light';
export {
  type Texture3DDesc,
  type Texture3DFormat,
  type Texture3DHandle,
  cloneTexture3DDesc,
  texture3DByteLength,
} from './texture3d-types';
export {
  type IblShadowConfig,
  type VoxelMeshInput,
  type VoxelizeOptions,
  createDefaultIblShadowConfig,
  voxelizeMeshesToTexture3D,
} from './voxel-ibl';
export {
  type AmbientLightData,
  type DirectionalLightData,
  type IShadowProjectionStrategy,
  MAX_FORWARD_LIGHTS,
  MAX_FORWARD_POINT_LIGHTS,
  type PointLightData,
  type RenderEnvironment,
  type ShadowCascadeSlice,
  type ShadowConfig,
  type ShadowTechnique,
  type SkyConfig,
  type SpotLightData,
  type WorldOverlayConfig,
  computeDirectionalShadowMatrix,
  computeShadowCascadeSplits,
  createDefaultEnvironment,
  createDefaultPostProcessConfig,
  createDefaultSkyConfig,
  createDefaultWorldOverlayConfig,
} from './lighting';
export { packDiskDensity, packKerrVolume } from './sky-backdrops';
export type { SeascapeConfig, SingularitySkyConfig } from './sky-backdrops';

export {
  type DrawDebugLinesCommand,
  type DrawDecalsCommand,
  type DrawInstancedBillboardsCommand,
  type DrawInstancedGrassCommand,
  type DrawSurfaceStrandsCommand,
  type DrawInstancedMeshCommand,
  type DrawInstancedShadowCommand,
  type DrawPrimitiveCommand,
  type DrawRibbonsCommand,
  type DrawShadowCasterCommand,
  type DrawSkyCommand,
  type FrameRenderStats,
  type FramebufferCopyOptions,
  type IRenderBackend,
  type PassProfileEntry,
  type PostProcessDistortionInput,
  type PostProcessSsrInput,
  type PostProcessTaaInput,
  type PostProcessUnderwaterInput,
  type PostProcessVolumetricInput,
  RENDER_BACKEND_TOKEN,
  type RenderCameraView,
  createEmptyFrameStats,
} from './render-backend';

export { type QueuedRenderItem, RenderQueue, type RenderSubmissionItem } from './render-queue';
export * from './bloom-config';
export * from './motion-blur';
export * from './lod';
export * from './static-batch';

export {
  OpaqueRenderPass,
  ParticleRenderPass,
  type RenderPass,
  type RenderPassContext,
  ShadowRenderPass,
  SkyRenderPass,
  TransparentRenderPass,
} from './render-pass';
export { DebugRenderPass, PostProcessRenderPass } from './postprocess-pass';
export { SceneOverlayRenderPass, type SceneOverlayOptions } from './overlay-pass';
export {
  type InstancedMeshBatch,
  MESH_INSTANCE_ANIM_FLOATS,
  MESH_INSTANCE_FLOATS,
  computeInstancedMeshBounds,
  createVatTextureDesc,
  packMeshInstance,
  packMeshInstanceAnim,
  packMeshInstanceEmissive,
  packMeshInstanceTRS,
} from './instanced-mesh';
export { ScenePicker, type ScenePickHit, type ScenePickInput } from './picking';
export {
  COLOR_LUT_SIZE,
  type ColorGradingLutPreset,
  type DayNightAtmosphereSample,
  applyDayNightToEnvironment,
  createColorGradingLutDesc,
  evaluateDayNightCycle,
} from './color-grading-lut';
export {
  RenderGraph,
  type RenderGraphHazard,
  type RenderGraphValidationResult,
} from './render-graph';
export {
  ScreenSpaceDataPipeline,
  type ScreenSpaceFrameDescriptor,
  type ScreenSpaceSnapshotResult,
  type SnapshotAcquireOptions,
  computeColorPyramidMaxMip,
} from './screen-space-data';
export {
  type TransientPoolStats,
  TransientRenderTargetPool,
  type TransientTargetSpec,
} from './transient-target-pool';
export {
  type CsmFrameData,
  MAX_SHADOW_CASCADES,
  type ShadowViewportRect,
  computeCascadeShadowMatrices,
  createCsmFrameData,
  getCascadeAtlasViewport,
} from './csm';
export {
  type LocalShadowFrameData,
  type LocalShadowTile,
  LocalShadowAtlasPrep,
  MAX_LOCAL_SHADOW_TILES,
  createLocalShadowFrameData,
  getLocalShadowTileViewport,
  hasShadowCastingLocalLights,
  selectPointShadowCubeFace,
} from './local-shadows';
export {
  type DecalDesc,
  type DecalPattern,
  type PreparedDecalInstance,
  evaluateDecalLifecycleAlpha,
  prepareDecalBatch,
} from './decal';
export { DecalRenderPass } from './decal-pass';
export {
  type LocalFogVolume,
  type LocalFogVolumeShape,
  MAX_LOCAL_FOG_VOLUMES,
  type VolumetricDebugView,
  type VolumetricFogConfig,
  createDefaultVolumetricFogConfig,
  createLocalFogVolume,
} from './volumetric-config';
export {
  type JitterOffset,
  type TaaConfig,
  type TaaDebugView,
  applyProjectionJitter,
  computeHaltonJitter,
  createDefaultTaaConfig,
  halton,
} from './taa-config';
export {
  type IrradianceVolume,
  type IrradianceVolumeDesc,
  type LightProbeGiConfig,
  PROBE_ATLAS_TEXELS_PER_PROBE,
  PROBE_MAX_HDR_RADIANCE,
  SH_FLOATS_PER_PROBE,
  createDefaultLightProbeGiConfig,
  createIrradianceVolume,
  getProbeWorldPosition,
  packIrradianceVolumeAtlas,
  sampleIrradianceVolume,
  shAddDirectionalSample,
  shAddHemisphere,
  shClear,
  shEvaluateIrradiance,
} from './light-probes';
export {
  type GiBakeSceneInput,
  type GiBounceSurface,
  type GiOccluderBox,
  type GiPointEmitter,
  bakeIrradianceVolume,
} from './probe-baker';
export { DistortionRenderPass } from './distortion-pass';
export { RefractionRenderPass } from './refraction-pass';
export { WaterRenderPass } from './water-pass';
export { type SsrConfig, type SsrDebugView, createDefaultSsrConfig } from './ssr-config';
export {
  type UnderwaterConfig,
  type WaterMaterialParams,
  createDefaultUnderwaterConfig,
  createDefaultWaterMaterialParams,
} from './water-params';

export {
  type GtaoConfig,
  type GtaoDebugView,
  type StylizedMaterialParams,
  type StylizedMaterialParamsOptions,
  type TerrainSplatParams,
  type TerrainSplatParamsOptions,
  createDefaultGtaoConfig,
  createStylizedMaterialParams,
  createTerrainSplatParams,
} from './material-stylized';
export {
  type ProceduralMaterialPreset,
  type ProceduralPbrTextureSet,
  type ProceduralSurfaceSample,
  createProceduralPbrTextures,
  evaluateProceduralMaterialSample,
  getPresetNormalStrength,
} from './procedural-materials';
export {
  type TerrainAtlasTextureSet,
  createTerrainAtlasTextures,
} from './procedural-terrain-atlases';
export { createBevelNormalMapDesc, createCheckerTextureDesc } from './procedural-textures';
export {
  type FoliageWindParams,
  GRASS_INSTANCE_FLOATS,
  type GrassBatch,
  type GrassInteractorUniform,
  MAX_GRASS_INTERACTORS,
  MAX_WIND_IMPULSES,
  type WindConfig,
  type WindImpulseUniform,
  createDefaultWindConfig,
  createFoliageWindParams,
} from './wind-grass';
export { ForwardRenderer, RENDERER_TOKEN } from './renderer';
export {
  type BackendPrewarmBillboardEntry,
  type BackendPrewarmMeshEntry,
  type BackendPrewarmPlan,
  type PrewarmAbortSignal,
  type PrewarmResult,
  createEmptyPrewarmResult,
} from './prewarm-types';
export { type PrewarmSceneInput, buildBackendPrewarmPlan, runRendererPrewarm } from './prewarm';
export { CoreRenderer } from './core-renderer';
export { createCoreGraphicsSession } from './core-factory';
export { CoreGraphicsSession } from './core-session';
export {
  CoreMaterial,
  computeCoreShadowMatrix,
  createCoreEnvironment,
  createEmptyCoreFrameStats,
  type CoreBackendAdapter,
  type CoreBackendAttempt,
  type CoreBackendCandidate,
  type CoreDrawPrimitiveCommand,
  type CoreDrawShadowCommand,
  type CoreEnvironment,
  type CoreFrameInput,
  type CoreFrameStats,
  type CoreMaterialOptions,
  type CorePostProcessConfig,
  type CoreRenderItem,
  type CoreShadingModel,
  type CoreShadowConfig,
  type CreateCoreGraphicsSessionOptions,
  type ICoreRenderBackend,
} from './core-types';
export { createGraphicsSession } from './graphics-factory';
export { GraphicsSession } from './graphics-session';
export type {
  AdaptiveResolutionOptions,
  CreateGraphicsSessionOptions,
  GraphicsAbortSignal,
  GraphicsBakedEnvironment,
  GraphicsBackendAdapter,
  GraphicsBackendAttempt,
  GraphicsBackendCandidate,
  GraphicsFrameInput,
  GraphicsSessionState,
  GraphicsStatusEvent,
} from './graphics-types';
export {
  type BakeHdrEnvironmentOptions,
  type BakedHdrEnvironment,
  type HdrEnvironmentSource,
  bakeHdrEnvironment,
  evaluateIrradianceSh,
  float16ToFloat32,
  float32ToFloat16,
  generateBrdfLut,
} from './ibl-bake';
export { type EnvironmentBakeOptions, type EnvironmentBakeResult } from './environment-bake';
export { createCoastalHdr, createStudioHdr, createWhiteFurnaceHdr } from './ibl-presets';
export {
  SELECTION_LEDGER_SCHEMA_VERSION,
  type CapabilityProfile,
  type CandidateBudgetPolicy,
  type CandidateEvalStatus,
  type CandidateEvaluation,
  type CandidateMeasurement,
  type CandidateSpec,
  type SelectCandidateInput,
  type SelectionBackendKind,
  type SelectionLedger,
  findMissingCapabilities,
  replaySelectionLedger,
  selectBestCandidate,
} from './candidate-selector';
export {
  COMPRESSED_TEXTURE_CAPABILITY,
  type SelectTextureFormatResult,
  compressedBlockBytes,
  compressedTextureByteLength,
  encodeSolidAstc4x4Block,
  encodeSolidBc7Block,
  encodeSolidEtc2Rgba8Block,
  isCompressedTextureFormat,
  selectCompressedTextureFormat,
} from './compressed-texture';
export {
  CLIPPING_UNIFORM_FLOATS,
  MAX_CLIPPING_PLANES,
  type ClippingPlane,
  cloneClippingPlanes,
  createClippingPlane,
  packClippingPlanes,
  setClippingPlaneFromNormalAndPoint,
} from './clipping';
export {
  SubmissionOverrideBuilder,
  type SubmissionOverrideOptions,
  applyMaterialOverrides,
} from './submission-override';
export { MockRenderBackend, type RecordedDrawCall } from './mock-backend';
export { RendererModule } from './renderer-module';
export * from './surface-strands';
