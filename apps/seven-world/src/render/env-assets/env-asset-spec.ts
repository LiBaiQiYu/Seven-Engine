import type { QualityTier } from '@ure/core';

/**
 * Unified Scene-Agnostic Environment Art & Technical Specification (Phase 2).
 *
 * Calibrated toward a realistic desaturated mountain-sanctuary aesthetic:
 * - Weathered limestone-grey stonework (`#666a66..#928b7b`)
 * - Muted olive-moss highlands (`#3d4e29..#66723a`)
 * - Damp earthy loam & gravel (`#565041..#726956`)
 * - Cool slate rock escarpments (`#444b52..#737774`)
 * - Deep crimson autumn accents (`#8a2a24`)
 * - Misty blue-grey chasm depth (`#6f849c`)
 */

export const UNIFIED_ENV_PALETTE = Object.freeze({
  limestoneDarkHex: 0x5e615b,
  limestoneCoolHex: 0x666a66,
  limestoneMidHex: 0x7c7b72,
  limestoneWarmHex: 0x928b7b,
  mortarEarthHex: 0x30322a,
  oliveMossDarkHex: 0x3d4e29,
  oliveMossMidHex: 0x4e5e30,
  oliveMossLitHex: 0x66723a,
  dampEarthDarkHex: 0x565041,
  dampEarthMidHex: 0x726956,
  slateRockDarkHex: 0x444b52,
  slateRockMidHex: 0x5c6264,
  slateRockLitHex: 0x737774,
  basaltDarkHex: 0x1e2024,
  basaltMidHex: 0x484c52,
  basaltLitHex: 0x65686e,
  crimsonAccentHex: 0x8a2a24,
  mistBlueGreyHex: 0x6f849c,
});

export interface GroundMaterialSpec {
  readonly id: string;
  readonly biome: 'radiant' | 'dire' | 'shared';
  readonly atlasLayer: 0 | 1 | 2 | 3;
  readonly albedoLumaRange: readonly [number, number];
  readonly roughnessRange: readonly [number, number];
  readonly heightRange: readonly [number, number];
  readonly tileWorldMeters: number;
  readonly normalStrength: number;
  readonly pomWeight: number;
}

export const GROUND_MATERIAL_LIBRARY: readonly GroundMaterialSpec[] = Object.freeze([
  {
    id: 'mossy-highland-turf',
    biome: 'radiant',
    atlasLayer: 0,
    albedoLumaRange: [55, 118],
    roughnessRange: [0.84, 0.95],
    heightRange: [0.24, 0.58],
    tileWorldMeters: 6.7,
    normalStrength: 2.2,
    pomWeight: 0.0,
  },
  {
    id: 'weathered-earth-gravel',
    biome: 'radiant',
    atlasLayer: 1,
    albedoLumaRange: [65, 128],
    roughnessRange: [0.8, 0.95],
    heightRange: [0.22, 0.56],
    tileWorldMeters: 7.5,
    normalStrength: 2.5,
    pomWeight: 0.18,
  },
  {
    id: 'ancient-ashlar-flagstone',
    biome: 'radiant',
    atlasLayer: 2,
    albedoLumaRange: [44, 152],
    roughnessRange: [0.66, 0.96],
    heightRange: [0.07, 0.95],
    tileWorldMeters: 8.57,
    normalStrength: 4.1,
    pomWeight: 0.85,
  },
  {
    id: 'riverbed-slate-shale',
    biome: 'shared',
    atlasLayer: 3,
    albedoLumaRange: [34, 96],
    roughnessRange: [0.72, 0.96],
    heightRange: [0.08, 0.88],
    tileWorldMeters: 10.0,
    normalStrength: 3.5,
    pomWeight: 0.78,
  },
  {
    id: 'ashen-shale-ground',
    biome: 'dire',
    atlasLayer: 0,
    albedoLumaRange: [42, 112],
    roughnessRange: [0.82, 0.95],
    heightRange: [0.24, 0.58],
    tileWorldMeters: 6.7,
    normalStrength: 2.8,
    pomWeight: 0.0,
  },
  {
    id: 'scorched-rust-earth',
    biome: 'dire',
    atlasLayer: 1,
    albedoLumaRange: [48, 112],
    roughnessRange: [0.85, 0.96],
    heightRange: [0.22, 0.56],
    tileWorldMeters: 7.5,
    normalStrength: 2.4,
    pomWeight: 0.18,
  },
  {
    id: 'weathered-basalt-flagstone',
    biome: 'dire',
    atlasLayer: 2,
    albedoLumaRange: [28, 116],
    roughnessRange: [0.64, 0.95],
    heightRange: [0.08, 0.94],
    tileWorldMeters: 8.57,
    normalStrength: 4.2,
    pomWeight: 0.85,
  },
]);

export interface RockMaterialSpec {
  readonly id: string;
  readonly phase: 'P1';
  readonly baseHex: number;
  readonly accentHex: number;
  readonly roughnessRange: readonly [number, number];
  readonly strataAspect: number;
  readonly normalScale: number;
}

export const ROCK_MATERIAL_LIBRARY: readonly RockMaterialSpec[] = Object.freeze([
  {
    id: 'cool-slate-escarpment',
    phase: 'P1',
    baseHex: UNIFIED_ENV_PALETTE.slateRockMidHex,
    accentHex: UNIFIED_ENV_PALETTE.slateRockLitHex,
    roughnessRange: [0.76, 0.96],
    strataAspect: 2.4,
    normalScale: 1.75,
  },
  {
    id: 'mossy-ledge-cap',
    phase: 'P1',
    baseHex: UNIFIED_ENV_PALETTE.oliveMossDarkHex,
    accentHex: UNIFIED_ENV_PALETTE.dampEarthMidHex,
    roughnessRange: [0.88, 0.98],
    strataAspect: 1.2,
    normalScale: 1.25,
  },
  {
    id: 'bastion-retaining-masonry',
    phase: 'P1',
    baseHex: UNIFIED_ENV_PALETTE.limestoneMidHex,
    accentHex: UNIFIED_ENV_PALETTE.limestoneDarkHex,
    roughnessRange: [0.72, 0.92],
    strataAspect: 2.8,
    normalScale: 1.5,
  },
  {
    id: 'volcanic-basalt-cliff',
    phase: 'P1',
    baseHex: UNIFIED_ENV_PALETTE.basaltMidHex,
    accentHex: UNIFIED_ENV_PALETTE.basaltDarkHex,
    roughnessRange: [0.68, 0.94],
    strataAspect: 2.1,
    normalScale: 1.85,
  },
]);

export interface VegetationAssetSpec {
  readonly id: string;
  readonly phase: 'P2' | 'P3';
  readonly baseHex: number;
  readonly tipHex: number;
  readonly heightRangeMeters: readonly [number, number];
  readonly maxInstancesPerZone: number;
}

export const VEGETATION_ASSET_LIBRARY: readonly VegetationAssetSpec[] = Object.freeze([
  {
    id: 'olive-highland-brush-grass',
    phase: 'P2',
    baseHex: UNIFIED_ENV_PALETTE.oliveMossDarkHex,
    tipHex: UNIFIED_ENV_PALETTE.oliveMossLitHex,
    heightRangeMeters: [0.55, 1.65],
    maxInstancesPerZone: 1450,
  },
  {
    id: 'cliffside-fern-vine-tuft',
    phase: 'P2',
    baseHex: 0x304224,
    tipHex: 0x556835,
    heightRangeMeters: [0.8, 2.6],
    maxInstancesPerZone: 160,
  },
  {
    id: 'stone-edge-moss-clump',
    phase: 'P3',
    baseHex: UNIFIED_ENV_PALETTE.oliveMossDarkHex,
    tipHex: UNIFIED_ENV_PALETTE.oliveMossMidHex,
    heightRangeMeters: [0.12, 0.34],
    maxInstancesPerZone: 240,
  },
  {
    id: 'wet-riverbank-reeds',
    phase: 'P2',
    baseHex: 0x24361f,
    tipHex: 0x8b9448,
    heightRangeMeters: [0.65, 1.8],
    maxInstancesPerZone: 1300,
  },
]);

export interface TreeAssetSpec {
  readonly id: string;
  readonly phase: 'P2';
  readonly archetype: 'oak' | 'pine' | 'blossom';
  readonly barkHex: number;
  readonly canopyHex: number;
  readonly heightMeters: number;
  readonly lodSwapRadius: number;
}

export const TREE_ASSET_LIBRARY: readonly TreeAssetSpec[] = Object.freeze([
  {
    id: 'gnarled-olive-oak',
    phase: 'P2',
    archetype: 'oak',
    barkHex: 0x4c4237,
    canopyHex: 0x4c5f32,
    heightMeters: 6.2,
    lodSwapRadius: 0.14,
  },
  {
    id: 'alpine-conifer-pine',
    phase: 'P2',
    archetype: 'pine',
    barkHex: 0x473d33,
    canopyHex: 0x354a2d,
    heightMeters: 6.8,
    lodSwapRadius: 0.14,
  },
  {
    id: 'crimson-cliff-maple',
    phase: 'P2',
    archetype: 'blossom',
    barkHex: 0x3e322b,
    canopyHex: UNIFIED_ENV_PALETTE.crimsonAccentHex,
    heightMeters: 5.9,
    lodSwapRadius: 0.14,
  },
  {
    id: 'charred-dire-deadwood',
    phase: 'P2',
    archetype: 'oak',
    barkHex: 0x2b2827,
    canopyHex: 0x62312a,
    heightMeters: 6.0,
    lodSwapRadius: 0.14,
  },
]);

export interface EnvironmentDecalSpec {
  readonly id: string;
  readonly phase: 'P3';
  readonly enginePattern: 'texture' | 'crack' | 'scorch' | 'puddle';
  readonly angleFade: number;
  readonly maxActiveDecals: number;
  readonly opacityRange: readonly [number, number];
}

export const ENVIRONMENT_DECAL_LIBRARY: readonly EnvironmentDecalSpec[] = Object.freeze([
  {
    id: 'moss-encroachment',
    phase: 'P3',
    enginePattern: 'texture',
    angleFade: 0.45,
    maxActiveDecals: 32,
    opacityRange: [0.38, 0.72],
  },
  {
    id: 'cracked-stone-wear',
    phase: 'P3',
    enginePattern: 'crack',
    angleFade: 0.5,
    maxActiveDecals: 24,
    opacityRange: [0.42, 0.78],
  },
  {
    id: 'tower-contact-ao',
    phase: 'P3',
    enginePattern: 'scorch',
    angleFade: 0.4,
    maxActiveDecals: 16,
    opacityRange: [0.28, 0.48],
  },
  {
    id: 'damp-puddle-seep',
    phase: 'P3',
    enginePattern: 'puddle',
    angleFade: 0.55,
    maxActiveDecals: 12,
    opacityRange: [0.35, 0.65],
  },
]);

export interface NaturalLightingPresetSpec {
  readonly id: 'misty-daylight' | 'amber-dusk' | 'silver-night';
  readonly sunHex: number;
  readonly sunIntensity: number;
  readonly ambientSkyHex: number;
  readonly ambientGroundHex: number;
  readonly fogHex: number;
  readonly exposure: number;
  readonly saturation: number;
}

export const NATURAL_LIGHTING_PRESETS: readonly NaturalLightingPresetSpec[] = Object.freeze([
  {
    id: 'misty-daylight',
    sunHex: 0xf6eedb,
    sunIntensity: 1.95,
    ambientSkyHex: 0x829ab3,
    ambientGroundHex: 0x454337,
    fogHex: UNIFIED_ENV_PALETTE.mistBlueGreyHex,
    exposure: 1.02,
    saturation: 0.96,
  },
  {
    id: 'amber-dusk',
    sunHex: 0xf2b579,
    sunIntensity: 1.65,
    ambientSkyHex: 0x5c6984,
    ambientGroundHex: 0x3b312b,
    fogHex: 0x5b6478,
    exposure: 0.98,
    saturation: 1.02,
  },
  {
    id: 'silver-night',
    sunHex: 0x9ab4d6,
    sunIntensity: 1.08,
    ambientSkyHex: 0x314563,
    ambientGroundHex: 0x1e242c,
    fogHex: 0x2a384c,
    exposure: 0.92,
    saturation: 0.9,
  },
]);

export interface GroundQualityBudget {
  readonly tier: QualityTier;
  readonly atlasTileSize: number;
  readonly weightMapWidth: number;
  readonly weightMapHeight: number;
  readonly pomSteps: number;
  readonly pomScale: number;
  readonly maxAnisotropy: number;
}

export type AssetScaleTier = 'XS' | 'S' | 'M' | 'L' | 'XL';

export type AssetDomain = 'environment' | 'gameplay';

export interface AssetScaleStandardSpec {
  readonly tier: AssetScaleTier;
  readonly domain: AssetDomain;
  readonly assetTypes: readonly string[];
  readonly primaryRole: string;
  readonly castShadow: boolean;
  readonly lodPolicy: string;
}

export const ASSET_SCALE_STANDARDS: readonly AssetScaleStandardSpec[] = Object.freeze([
  {
    tier: 'XS',
    domain: 'environment',
    assetTypes: ['small-grass-tuft', 'pebbles', 'contact-moss'],
    primaryRole: 'Enrich ground surface transitions, flagstone seams & damp rock bases',
    castShadow: false,
    lodPolicy: 'Distance-scaled GPU instancing; disabled below balanced when dense',
  },
  {
    tier: 'S',
    domain: 'environment',
    assetTypes: ['grass-clump', 'low-shrub', 'small-ground-plant'],
    primaryRole: 'Bridge stone roads, shoulders, riverbanks & rock footings organically',
    castShadow: false,
    lodPolicy: 'GPU instancing with colony masking; culled from central carriageway',
  },
  {
    tier: 'M',
    domain: 'gameplay',
    assetTypes: ['tactical-gameplay-brush'],
    primaryRole: 'Decoupled MOBA vision-blocking concealment zones (exact blueprint bounds)',
    castShadow: false,
    lodPolicy: 'Independent QualityTier density (0.62x/1.0x/1.25x); theme-swappable visual layer',
  },
  {
    tier: 'M',
    domain: 'environment',
    assetTypes: ['medium-shrub', 'riverbank-boulder', 'broken-border-segment'],
    primaryRole: 'Secondary environmental volume & shoreline silhouette framing',
    castShadow: false,
    lodPolicy: 'Merged cross-biome per-instance tinting batches',
  },
  {
    tier: 'L',
    domain: 'environment',
    assetTypes: ['canopy-tree', 'dire-crimson-tree', 'charred-tree', 'large-rock'],
    primaryRole: 'Asymmetric focal composition & vertical silhouette framing outside rims',
    castShadow: true,
    lodPolicy: 'Trunk casts shadows; alpha-cutout leaf cards skip shadow pass',
  },
  {
    tier: 'XL',
    domain: 'environment',
    assetTypes: ['mountain-massif', 'canyon-cloud-sea', 'waterfall-cascade'],
    primaryRole: 'Monumental abyssal scale, aerial perspective & water-to-chasm framing',
    castShadow: false,
    lodPolicy: '3-tier geometric detail (near/mid/far) + single-cache shader extensions',
  },
]);

export interface GroundCoverAssetSpec {
  readonly id: string;
  readonly tier: 'XS' | 'S';
  readonly biome: 'radiant' | 'dire' | 'shared';
  readonly heightRangeMeters: readonly [number, number];
  readonly placements: string;
}

export const GROUND_COVER_ASSET_LIBRARY: readonly GroundCoverAssetSpec[] = Object.freeze([
  {
    id: 'xs-grass-tuft',
    tier: 'XS',
    biome: 'radiant',
    heightRangeMeters: [0.14, 0.32],
    placements: 'Flagstone edges, sparse outer mortar seams & turf-stone transitions',
  },
  {
    id: 's-grass-clump',
    tier: 'S',
    biome: 'radiant',
    heightRangeMeters: [0.34, 0.72],
    placements: 'Road shoulders, parapet footings & damp riverbank edges',
  },
  {
    id: 'contact-moss-pad',
    tier: 'XS',
    biome: 'shared',
    heightRangeMeters: [0.06, 0.18],
    placements: 'Damp stone rims, riverbank boulders, cliff bases & Dire dark basalt footings',
  },
  {
    id: 'small-ground-plant',
    tier: 'S',
    biome: 'shared',
    heightRangeMeters: [0.22, 0.48],
    placements: 'Broadleaf rosettes, wildflowers & hardy volcanic scrub in natural colonies',
  },
]);

export interface DireVegetationAssetSpec {
  readonly id: string;
  readonly tier: 'XS' | 'S' | 'L';
  readonly barkHex: number;
  readonly foliageHex: number;
  readonly heightRangeMeters: readonly [number, number];
  readonly role: string;
}

export const DIRE_VEGETATION_ASSET_LIBRARY: readonly DireVegetationAssetSpec[] = Object.freeze([
  {
    id: 'dire-crimson-tree',
    tier: 'L',
    barkHex: 0x2f2523,
    foliageHex: 0x8f2822,
    heightRangeMeters: [5.6, 7.2],
    role: 'Primary gnarled Dire canopy specimen with tiered deep-garnet leaf sprays',
  },
  {
    id: 'dire-dark-shrub',
    tier: 'S',
    barkHex: 0x261e1e,
    foliageHex: 0x5c202a,
    heightRangeMeters: [0.72, 1.15],
    role: 'Low dark-plum & burgundy asymmetric understory shrub beneath Dire roots',
  },
  {
    id: 'dire-charred-tree',
    tier: 'L',
    barkHex: 0x272322,
    foliageHex: 0x7c3424,
    heightRangeMeters: [5.0, 6.6],
    role: 'Lightning-split scorched trunk with sparse drooping burnt-rust relic foliage',
  },
  {
    id: 'dire-thorn-bush',
    tier: 'S',
    barkHex: 0x2a2020,
    foliageHex: 0x6f2626,
    heightRangeMeters: [0.68, 1.08],
    role: 'Spiky dark bramble tangle with sparse crimson leaves flanking cliff edges',
  },
  {
    id: 'volcanic-ground-cover',
    tier: 'S',
    barkHex: 0x3b302c,
    foliageHex: 0x78402a,
    heightRangeMeters: [0.22, 0.44],
    role: 'Scorched ash-brown & rust-ochre hardy rosettes along Dire rock fissures',
  },
  {
    id: 'dire-dark-moss',
    tier: 'XS',
    barkHex: 0x2b2d29,
    foliageHex: 0x465046,
    heightRangeMeters: [0.06, 0.16],
    role: 'Muted charcoal-olive mineral moss clinging to basalt ledges & wet cliff bases',
  },
]);

export function resolveGroundQualityBudget(tier: QualityTier): GroundQualityBudget {
  switch (tier) {
    case 'performance':
      return {
        tier,
        atlasTileSize: 256,
        weightMapWidth: 512,
        weightMapHeight: 256,
        pomSteps: 6,
        pomScale: 0.026,
        maxAnisotropy: 4,
      };
    case 'balanced':
      return {
        tier,
        atlasTileSize: 384,
        weightMapWidth: 768,
        weightMapHeight: 384,
        pomSteps: 12,
        pomScale: 0.038,
        maxAnisotropy: 8,
      };
    case 'quality':
    case 'ultra':
      return {
        tier,
        atlasTileSize: 512,
        weightMapWidth: 1024,
        weightMapHeight: 512,
        pomSteps: 16,
        pomScale: 0.042,
        maxAnisotropy: 8,
      };
  }
}
