/**
 * `@ure/renderer-core/pipeline` — Lighting, post-processing, render passes, render graph,
 * queue/LOD/static batching, prewarm, picking, IBL baking, and voxel/probe GI (ADR-0142).
 */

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
} from '../lighting';
export {
  MAX_EXTRA_DIRECTIONAL_LIGHTS,
  createDirectionalLight,
  createPointLight,
  createSpotLight,
} from '../directional-light';
export {
  MAX_RECT_AREA_LIGHTS,
  type RectAreaLightData,
  createRectAreaLight,
} from '../rect-area-light';
export {
  type ResolvedDofParams,
  evalToneMapAgx,
  evalToneMapNeutral,
  resolvePhysicalDofParams,
  toneMappingModeToInt,
} from '../post-grade';
export {
  DEFAULT_BLOOM_LEVEL_DECAY,
  MAX_BLOOM_LEVELS,
  bloomLevelSize,
  bloomLevelWeight,
  resolveBloomLevelCount,
} from '../bloom-config';
export {
  MAX_MOTION_BLUR_UV_VELOCITY,
  invertMat4ToArray,
  resolveMotionBlurSamples,
  resolveMotionBlurStrength,
} from '../motion-blur';
export {
  COLOR_LUT_SIZE,
  type ColorGradingLutPreset,
  type DayNightAtmosphereSample,
  applyDayNightToEnvironment,
  createColorGradingLutDesc,
  evaluateDayNightCycle,
} from '../color-grading-lut';
export {
  type JitterOffset,
  type TaaConfig,
  type TaaDebugView,
  applyProjectionJitter,
  computeHaltonJitter,
  createDefaultTaaConfig,
  halton,
} from '../taa-config';
export { type SsrConfig, type SsrDebugView, createDefaultSsrConfig } from '../ssr-config';
export {
  type LocalFogVolume,
  type LocalFogVolumeShape,
  MAX_LOCAL_FOG_VOLUMES,
  type VolumetricDebugView,
  type VolumetricFogConfig,
  createDefaultVolumetricFogConfig,
  createLocalFogVolume,
} from '../volumetric-config';
export {
  type CsmFrameData,
  MAX_SHADOW_CASCADES,
  type ShadowViewportRect,
  computeCascadeShadowMatrices,
  createCsmFrameData,
  getCascadeAtlasViewport,
} from '../csm';
export {
  type LocalShadowFrameData,
  type LocalShadowTile,
  LocalShadowAtlasPrep,
  MAX_LOCAL_SHADOW_TILES,
  createLocalShadowFrameData,
  getLocalShadowTileViewport,
  hasShadowCastingLocalLights,
  selectPointShadowCubeFace,
} from '../local-shadows';
export { type QueuedRenderItem, RenderQueue, type RenderSubmissionItem } from '../render-queue';
export {
  type MeshBoundsLookup,
  type RenderLodLevel,
  computeScreenSpaceRadius,
  selectLodLevelIndex,
} from '../lod';
export {
  type StaticBatchEntry,
  type StaticBatchGroup,
  type StaticBatchOptions,
  buildStaticBatches,
} from '../static-batch';
export {
  OpaqueRenderPass,
  ParticleRenderPass,
  type RenderPass,
  type RenderPassContext,
  SkyRenderPass,
  TransparentRenderPass,
} from '../render-pass';
export { ShadowRenderPass } from '../shadow-pass';
export { DebugRenderPass, PostProcessRenderPass } from '../postprocess-pass';
export { SceneOverlayRenderPass, type SceneOverlayOptions } from '../overlay-pass';
export { DecalRenderPass } from '../decal-pass';
export { DistortionRenderPass } from '../distortion-pass';
export { RefractionRenderPass } from '../refraction-pass';
export { WaterRenderPass } from '../water-pass';
export {
  RenderGraph,
  type RenderGraphHazard,
  type RenderGraphValidationResult,
} from '../render-graph';
export {
  ScreenSpaceDataPipeline,
  type ScreenSpaceFrameDescriptor,
  type ScreenSpaceSnapshotResult,
  type SnapshotAcquireOptions,
  computeColorPyramidMaxMip,
} from '../screen-space-data';
export {
  type TransientPoolStats,
  TransientRenderTargetPool,
  type TransientTargetSpec,
} from '../transient-target-pool';
export { ForwardRenderer, RENDERER_TOKEN } from '../renderer';
export { RendererModule } from '../renderer-module';
export { type PrewarmSceneInput, buildBackendPrewarmPlan, runRendererPrewarm } from '../prewarm';
export { ScenePicker, type ScenePickHit, type ScenePickInput } from '../picking';
export {
  type BakeHdrEnvironmentOptions,
  type BakedHdrEnvironment,
  type HdrEnvironmentSource,
  bakeHdrEnvironment,
  evaluateIrradianceSh,
  float16ToFloat32,
  float32ToFloat16,
  generateBrdfLut,
} from '../ibl-bake';
export { createCoastalHdr, createStudioHdr, createWhiteFurnaceHdr } from '../ibl-presets';
export { type EnvironmentBakeOptions, type EnvironmentBakeResult } from '../environment-bake';
export {
  type IblShadowConfig,
  type VoxelMeshInput,
  type VoxelizeOptions,
  createDefaultIblShadowConfig,
  voxelizeMeshesToTexture3D,
} from '../voxel-ibl';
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
} from '../light-probes';
export {
  type GiBakeSceneInput,
  type GiBounceSurface,
  type GiOccluderBox,
  type GiPointEmitter,
  bakeIrradianceVolume,
} from '../probe-baker';
