/**
 * `@ure/renderer-core/procedural` — Procedural PBR texture sets, dual-biome terrain atlases,
 * and utility normal/checker map generators (ADR-0135, ADR-0142).
 */

export {
  type ProceduralMaterialPreset,
  type ProceduralPbrTextureSet,
  type ProceduralSurfaceSample,
  createProceduralEmissiveTexture,
  createProceduralPbrTextures,
  evaluateProceduralEmissiveSample,
  evaluateProceduralMaterialSample,
  getPresetNormalStrength,
} from '../procedural-materials';
export {
  BLIGHT_TERRAIN_ATLAS_LAYERS,
  type DualBiomeTerrainAtlasTextureSet,
  SANCTUARY_TERRAIN_ATLAS_LAYERS,
  type TerrainAtlasTextureSet,
  type TerrainLayerQuad,
  createDualBiomeTerrainAtlasTextures,
  createTerrainAtlasTextures,
} from '../procedural-terrain-atlases';
export {
  type WaterNormalMapOptions,
  createBevelNormalMapDesc,
  createCheckerTextureDesc,
  createWaterNormalMapDesc,
} from '../procedural-textures';
