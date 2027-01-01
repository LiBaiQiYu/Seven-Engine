/**
 * `@ure/renderer-core/material` — Core `Material`, generic extension tokens, surface FX,
 * shader extensions, clipping planes, stylized/terrain/water/foliage parameters, surface strands,
 * decals, instanced mesh batches, and submission overrides (ADR-0142).
 */

export {
  type DistortionMode,
  Material,
  type MaterialExtensionToken,
  type MaterialOptions,
  type MaterialShadingModel,
  type RefractionStyle,
  createMaterialExtensionToken,
  createShadowMaterial,
  promoteCoreMaterial,
} from '../material';
export {
  type DissolveParams,
  type HologramParams,
  type ParallaxParams,
  type SubsurfaceParams,
  createDissolveParams,
  createHologramParams,
  createParallaxParams,
  createSubsurfaceParams,
} from '../surface-fx';
export {
  SHADER_EXT_UNIFORM_FLOATS,
  SHADER_EXT_VEC4_COUNT,
  type MaterialShaderExtension,
  type MaterialShaderExtensionOptions,
  type ShaderLanguageChunks,
  cloneShaderExtension,
  createShaderExtension,
} from '../shader-extension';
export {
  SHADER_EXT_FRAGMENT_VARS,
  SHADER_EXT_REFRACTION_FRAGMENT_VARS,
  SHADER_EXT_VERTEX_VARS,
  type ShaderExtensionAuditIssue,
  type ShaderExtensionAuditResult,
  type ShaderExtensionIssueCode,
  type ShaderExtensionIssueSeverity,
  assertShaderExtensionParity,
  auditShaderExtension,
} from '../shader-extension-audit';
export {
  CLIPPING_UNIFORM_FLOATS,
  MAX_CLIPPING_PLANES,
  type ClippingPlane,
  cloneClippingPlanes,
  createClippingPlane,
  packClippingPlanes,
  setClippingPlaneFromNormalAndPoint,
} from '../clipping';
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
} from '../material-stylized';
export {
  WATER_DEBUG_VIEWS,
  type UnderwaterConfig,
  type WaterDebugView,
  type WaterMaterialParams,
  createDefaultUnderwaterConfig,
  createDefaultWaterMaterialParams,
  parseWaterDebugView,
  waterDebugViewToInt,
} from '../water-params';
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
} from '../wind-grass';
export {
  SURFACE_STRAND_FLOATS,
  type SurfaceStrandBatch,
  type SurfaceStrandStatsTarget,
  computeSurfaceStrandLodCount,
  packSurfaceStrand,
  submitSurfaceStrands,
} from '../surface-strands';
export {
  type DecalDesc,
  type DecalPattern,
  type PreparedDecalInstance,
  evaluateDecalLifecycleAlpha,
  prepareDecalBatch,
} from '../decal';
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
} from '../instanced-mesh';
export {
  SubmissionOverrideBuilder,
  type SubmissionOverrideOptions,
  applyMaterialOverrides,
} from '../submission-override';
