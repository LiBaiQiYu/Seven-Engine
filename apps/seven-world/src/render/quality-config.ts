import type { QualityTier } from '@ure/core';

/**
 * Seven World quality preset registry controlling DPR, HDR post-processing, shadows,
 * contact shadows, GTAO, water refraction pyramid, decals, procedural texture resolution,
 * terrain POM budget, grass density, and DRS defaults.
 */
export type SevenWorldQualityTier = 'ultra-low' | 'low' | 'balanced' | 'high';
export type SevenWorldQualitySelection = SevenWorldQualityTier | 'auto';

export interface SevenWorldQualitySettings {
  readonly tier: SevenWorldQualityTier;
  readonly label: string;
  readonly coreTier: QualityTier;
  readonly dprCap: number;
  readonly postProcessEnabled: boolean;
  readonly shadowsEnabled: boolean;
  readonly shadowResolution: number;
  readonly cascadeCount: 2 | 3;
  readonly csmMaxDistance: number;
  readonly pcfEnabled: boolean;
  readonly contactShadowsEnabled: boolean;
  readonly contactShadowIntensity: number;
  readonly gtaoEnabled: boolean;
  readonly gtaoMultiBounce: boolean;
  readonly waterRefractionEnabled: boolean;
  readonly refractionQuality: 'half' | 'full';
  readonly sceneColorPyramidEnabled: boolean;
  readonly bloomEnabled: boolean;
  readonly fxaaEnabled: boolean;
  readonly decalsEnabled: boolean;
  readonly plumeGrassEnabled: boolean;
  readonly rockTexSize: number;
  readonly leafTexSize: number;
  readonly pbrTexSize: number;
  readonly terrainAtlasTileSize: number;
  readonly terrainWeightMapWidth: number;
  readonly terrainWeightMapHeight: number;
  readonly terrainPomSteps: number;
  readonly terrainPomScale: number;
  readonly terrainMaxAnisotropy: number;
  readonly minorDecorCastShadow: boolean;
  readonly vfxParticleScale: number;
  readonly vfxMaxDynamicLights: number;
  readonly vfxTrailPoints: number;
  readonly vfxDistortionSlots: number;
  readonly vfxSoftParticles: boolean;
  readonly vfxCullHalfSpan: number;
  readonly drsEnabledByDefault: boolean;
}

export interface HardwareQualityProbe {
  readonly backendId: 'webgpu' | 'webgl2';
  readonly gpuRendererInfo?: string | undefined;
  readonly hardwareConcurrency?: number | undefined;
  readonly deviceMemoryGb?: number | undefined;
  readonly isMobile?: boolean | undefined;
}

export const SEVEN_WORLD_QUALITY_ORDER: readonly SevenWorldQualityTier[] = [
  'ultra-low',
  'low',
  'balanced',
  'high',
];

export const SEVEN_WORLD_QUALITY_CONFIGS: Readonly<
  Record<SevenWorldQualityTier, SevenWorldQualitySettings>
> = {
  'ultra-low': {
    tier: 'ultra-low',
    label: '极低',
    coreTier: 'performance',
    dprCap: 0.85,
    postProcessEnabled: false,
    shadowsEnabled: false,
    shadowResolution: 512,
    cascadeCount: 2,
    csmMaxDistance: 44,
    pcfEnabled: false,
    contactShadowsEnabled: false,
    contactShadowIntensity: 0,
    gtaoEnabled: false,
    gtaoMultiBounce: false,
    waterRefractionEnabled: false,
    refractionQuality: 'half',
    sceneColorPyramidEnabled: false,
    bloomEnabled: false,
    fxaaEnabled: false,
    decalsEnabled: false,
    plumeGrassEnabled: false,
    rockTexSize: 128,
    leafTexSize: 128,
    pbrTexSize: 128,
    terrainAtlasTileSize: 128,
    terrainWeightMapWidth: 256,
    terrainWeightMapHeight: 128,
    terrainPomSteps: 0,
    terrainPomScale: 0,
    terrainMaxAnisotropy: 2,
    minorDecorCastShadow: false,
    vfxParticleScale: 0.3,
    vfxMaxDynamicLights: 0,
    vfxTrailPoints: 6,
    vfxDistortionSlots: 0,
    vfxSoftParticles: false,
    vfxCullHalfSpan: 44,
    drsEnabledByDefault: true,
  },
  low: {
    tier: 'low',
    label: '低',
    coreTier: 'performance',
    dprCap: 1.0,
    postProcessEnabled: true,
    shadowsEnabled: true,
    shadowResolution: 1024,
    cascadeCount: 2,
    csmMaxDistance: 64,
    pcfEnabled: false,
    contactShadowsEnabled: false,
    contactShadowIntensity: 0,
    gtaoEnabled: false,
    gtaoMultiBounce: false,
    waterRefractionEnabled: true,
    refractionQuality: 'half',
    sceneColorPyramidEnabled: false,
    bloomEnabled: false,
    fxaaEnabled: true,
    decalsEnabled: false,
    plumeGrassEnabled: false,
    rockTexSize: 256,
    leafTexSize: 192,
    pbrTexSize: 256,
    terrainAtlasTileSize: 256,
    terrainWeightMapWidth: 512,
    terrainWeightMapHeight: 256,
    terrainPomSteps: 6,
    terrainPomScale: 0.026,
    terrainMaxAnisotropy: 4,
    minorDecorCastShadow: false,
    vfxParticleScale: 0.55,
    vfxMaxDynamicLights: 0,
    vfxTrailPoints: 8,
    vfxDistortionSlots: 0,
    vfxSoftParticles: false,
    vfxCullHalfSpan: 54,
    drsEnabledByDefault: true,
  },
  balanced: {
    tier: 'balanced',
    label: '中',
    coreTier: 'balanced',
    dprCap: 1.5,
    postProcessEnabled: true,
    shadowsEnabled: true,
    shadowResolution: 1536,
    cascadeCount: 3,
    csmMaxDistance: 88,
    pcfEnabled: true,
    contactShadowsEnabled: true,
    contactShadowIntensity: 0.36,
    gtaoEnabled: true,
    gtaoMultiBounce: false,
    waterRefractionEnabled: true,
    refractionQuality: 'full',
    sceneColorPyramidEnabled: true,
    bloomEnabled: true,
    fxaaEnabled: true,
    decalsEnabled: true,
    plumeGrassEnabled: true,
    rockTexSize: 256,
    leafTexSize: 256,
    pbrTexSize: 256,
    terrainAtlasTileSize: 384,
    terrainWeightMapWidth: 768,
    terrainWeightMapHeight: 384,
    terrainPomSteps: 12,
    terrainPomScale: 0.038,
    terrainMaxAnisotropy: 8,
    minorDecorCastShadow: false,
    vfxParticleScale: 1.0,
    vfxMaxDynamicLights: 2,
    vfxTrailPoints: 14,
    vfxDistortionSlots: 1,
    vfxSoftParticles: true,
    vfxCullHalfSpan: 64,
    drsEnabledByDefault: true,
  },
  high: {
    tier: 'high',
    label: '高',
    coreTier: 'quality',
    dprCap: 2.0,
    postProcessEnabled: true,
    shadowsEnabled: true,
    shadowResolution: 2048,
    cascadeCount: 3,
    csmMaxDistance: 104,
    pcfEnabled: true,
    contactShadowsEnabled: true,
    contactShadowIntensity: 0.42,
    gtaoEnabled: true,
    gtaoMultiBounce: true,
    waterRefractionEnabled: true,
    refractionQuality: 'full',
    sceneColorPyramidEnabled: true,
    bloomEnabled: true,
    fxaaEnabled: true,
    decalsEnabled: true,
    plumeGrassEnabled: true,
    rockTexSize: 384,
    leafTexSize: 256,
    pbrTexSize: 256,
    terrainAtlasTileSize: 512,
    terrainWeightMapWidth: 1024,
    terrainWeightMapHeight: 512,
    terrainPomSteps: 16,
    terrainPomScale: 0.042,
    terrainMaxAnisotropy: 8,
    minorDecorCastShadow: true,
    vfxParticleScale: 1.25,
    vfxMaxDynamicLights: 4,
    vfxTrailPoints: 18,
    vfxDistortionSlots: 2,
    vfxSoftParticles: true,
    vfxCullHalfSpan: 74,
    drsEnabledByDefault: false,
  },
};

const SOFTWARE_GPU_RE = /swiftshader|llvmpipe|software|warp|basic render|mesa offscreen/i;
const LEGACY_IGPU_RE = /intel.*hd\b|mali-[g4t][0-6]\d|adreno\s*[345]\d\d|powervr/i;
const MODERN_IGPU_RE =
  /intel.*(uhd|iris\s*(?:\(r\)\s*)?xe|iris\s*plus)|radeon\s*(?:\(tm\)\s*)?(graphics|vega)|mali|adreno|immortalis/i;
const DISCRETE_GPU_RE = /nvidia|geforce|rtx|gtx|radeon\s*rx|apple\s*m\d|arc\s*a[57]/i;

/**
 * Deterministic hardware/GPU tier classifier used when quality selection is `'auto'`.
 */
export function detectRecommendedQualityTier(probe: HardwareQualityProbe): SevenWorldQualityTier {
  const info = (probe.gpuRendererInfo ?? '').trim();
  const cores = probe.hardwareConcurrency;
  const mem = probe.deviceMemoryGb;
  const lowMem = mem !== undefined && Number.isFinite(mem) && mem > 0 && mem <= 4;
  const tinyMem = mem !== undefined && Number.isFinite(mem) && mem > 0 && mem <= 2;

  if (info.length > 0 && SOFTWARE_GPU_RE.test(info)) {
    return 'ultra-low';
  }
  if ((cores !== undefined && cores > 0 && cores <= 2) || tinyMem) {
    return 'ultra-low';
  }
  if (info.length > 0 && LEGACY_IGPU_RE.test(info)) {
    return probe.backendId === 'webgl2' || lowMem ? 'ultra-low' : 'low';
  }
  if (info.length > 0 && DISCRETE_GPU_RE.test(info)) {
    if (probe.isMobile || lowMem) return 'low';
    return 'balanced';
  }
  if (
    (info.length > 0 && MODERN_IGPU_RE.test(info)) ||
    probe.isMobile ||
    lowMem ||
    (cores !== undefined && cores > 0 && cores <= 4)
  ) {
    return 'low';
  }
  if (probe.backendId === 'webgpu') {
    return 'balanced';
  }
  return cores !== undefined && cores >= 6 ? 'balanced' : 'low';
}

const QUALITY_STORAGE_KEY = 'sw-quality-tier';

export function parseSevenWorldQualityTier(
  raw: string | null | undefined,
): SevenWorldQualityTier | null {
  if (raw === 'ultra-low' || raw === 'low' || raw === 'balanced' || raw === 'high') return raw;
  return null;
}

export function parseSevenWorldQualitySelection(
  raw: string | null | undefined,
): SevenWorldQualitySelection | null {
  if (raw === 'auto') return 'auto';
  return parseSevenWorldQualityTier(raw);
}

export function cycleSevenWorldQualityTier(current: SevenWorldQualityTier): SevenWorldQualityTier {
  const idx = SEVEN_WORLD_QUALITY_ORDER.indexOf(current);
  return SEVEN_WORLD_QUALITY_ORDER[(idx + 1) % SEVEN_WORLD_QUALITY_ORDER.length] ?? 'balanced';
}

export function loadSavedQualitySelection(): SevenWorldQualitySelection {
  try {
    if (typeof localStorage === 'undefined') return 'auto';
    return parseSevenWorldQualitySelection(localStorage.getItem(QUALITY_STORAGE_KEY)) ?? 'auto';
  } catch {
    return 'auto';
  }
}

export function loadSavedQualityTier(): SevenWorldQualityTier {
  try {
    if (typeof localStorage === 'undefined') return 'balanced';
    return parseSevenWorldQualityTier(localStorage.getItem(QUALITY_STORAGE_KEY)) ?? 'balanced';
  } catch {
    return 'balanced';
  }
}

export function saveQualityTier(tier: SevenWorldQualityTier): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(QUALITY_STORAGE_KEY, tier);
  } catch {
    // Ignore storage errors in private browsing or restricted iframes.
  }
}
