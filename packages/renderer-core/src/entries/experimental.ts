/**
 * `@ure/renderer-core/experimental` — Quarantined legacy single-example contracts kept out of
 * the core barrel and published `@seven-engine/graphics` declaration closure (ADR-0142).
 */

export {
  FEATHER_EXTENSION_TOKEN,
  FEATHER_LIFT_COUNT,
  FEATHER_PALETTE_COUNT,
  FEATHER_SHADOW_FLOATS,
  FEATHER_UNIFORM_FLOATS,
  type FeatherMaterialOptions,
  type FeatherParams,
  cloneFeatherParams,
  createFeatherMaterial,
  createFeatherParams,
  getFeatherParams,
  isFeatherMaterial,
  packFeatherUniforms,
} from '../feather';
export {
  SEASCAPE_SKY_KEY,
  SINGULARITY_SKY_KEY,
  type SeascapeConfig,
  type SingularitySkyConfig,
  getSkySeascape,
  getSkySingularity,
  packDiskDensity,
  packKerrVolume,
  setSkySeascape,
  setSkySingularity,
} from '../sky-backdrops';
