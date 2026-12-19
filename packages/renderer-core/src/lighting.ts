import type { RectAreaLightData } from './rect-area-light';
export {
  MAX_RECT_AREA_LIGHTS,
  type RectAreaLightData,
  createRectAreaLight,
} from './rect-area-light';
import type { SeascapeConfig, SingularitySkyConfig } from './sky-backdrops';
import { type ColorLike, Matrix4, type Vec3Like, Vector3 } from '@ure/math';
import type {
  CubemapHandle,
  DebugViewMode,
  PostProcessConfig,
  RefractionConfig,
  TextureHandle,
} from './handles';
import { type LightProbeGiConfig, createDefaultLightProbeGiConfig } from './light-probes';
import { type GtaoConfig, createDefaultGtaoConfig } from './material-stylized';
import { type SsrConfig, createDefaultSsrConfig } from './ssr-config';
import { type TaaConfig, createDefaultTaaConfig } from './taa-config';
import { type VolumetricFogConfig, createDefaultVolumetricFogConfig } from './volumetric-config';
import { type UnderwaterConfig, createDefaultUnderwaterConfig } from './water-params';
import { type WindConfig, createDefaultWindConfig } from './wind-grass';

/**
 * Forward lighting, directional shadow configuration, and post-processing descriptors (URE-TD-001 §9.6–§9.8).
 */

/** Maximum simultaneous dynamic point + spot lights in the Forward `LightsBlock` UBO (ADR-0026). */
export const MAX_FORWARD_LIGHTS = 32;
/** Backwards-compatible alias for `MAX_FORWARD_LIGHTS` (expanded from 4 -> 32 via WebGL2 UBO). */
export const MAX_FORWARD_POINT_LIGHTS = MAX_FORWARD_LIGHTS;

export interface DirectionalLightData {
  /** Direction FROM surface TOWARD light source (automatically normalized when shading). */
  readonly direction: Vec3Like;
  readonly color: ColorLike;
  intensity: number;
  castShadow?: boolean | undefined;
}

export interface PointLightData {
  readonly id?: string | undefined;
  readonly position: Vector3;
  readonly color: { r: number; g: number; b: number; a: number };
  intensity: number;
  range: number;
  enabled?: boolean | undefined;
}

/** Dynamic conical spotlight sharing the 32-slot Forward `LightsBlock` UBO (ADR-0026). */
export interface SpotLightData {
  readonly id?: string | undefined;
  readonly position: Vector3;
  /** World-space light emission direction (normalized automatically when shading). */
  readonly direction: Vector3;
  readonly color: { r: number; g: number; b: number; a: number };
  intensity: number;
  range: number;
  /** Full-brightness inner cone half-angle in radians (default `0.32`). */
  innerConeAngle: number;
  /** Zero-intensity outer cone half-angle in radians (default `0.62`). */
  outerConeAngle: number;
  enabled?: boolean | undefined;
}

export interface AmbientLightData {
  readonly skyColor: ColorLike;
  readonly groundColor: ColorLike;
  intensity: number;
  /** Multiplier for environment IBL specular reflections on metallic/smooth surfaces. */
  iblIntensity: number;
  /** Optional mipmapped GGX prefiltered cubemap; when unset, legacy analytic IBL is used (ADR-0092). */
  envMap?: CubemapHandle | null | undefined;
  /** Optional 2D split-sum GGX BRDF LUT (`rgba16f` RG=scale,bias) paired with `envMap`. */
  brdfLut?: TextureHandle | null | undefined;
  /** Azimuthal environment rotation around world `+Y` in radians (default `0`). */
  envRotation?: number | undefined;
  /** Optional L2 Spherical Harmonics diffuse irradiance (`9 * 3 = 27` floats, pre-divided by `PI`). */
  irradianceSh?: Float32Array | null | undefined;
  /** Enable Fdez-Agüera (2019) multi-scattering specular compensation (default `true` when `envMap` is bound). */
  multiScatterEnabled?: boolean | undefined;
}

export type ShadowTechnique = 'single-map' | 'csm';

export interface ShadowCascadeSlice {
  readonly near: number;
  readonly far: number;
  readonly splitDepth: number;
}

export interface ShadowConfig {
  enabled: boolean;
  /** Shadow projection strategy (`'single-map'` default; `'csm'` enables 2x2 multi-cascade atlas, ADR-0020). */
  technique?: ShadowTechnique | undefined;
  /** Number of cascades when using `'csm'` (1..4, default `3`). */
  cascadeCount?: number | undefined;
  /** PSSM log-linear split factor in `[0, 1]` (default `0.65`). */
  cascadeLambda?: number | undefined;
  /** Maximum CSM view distance in world meters (default `65`). */
  csmMaxDistance?: number | undefined;
  /** Smooth cross-fade fraction `[0, 0.35]` across cascade boundaries (default `0.14`). */
  csmBlendFraction?: number | undefined;
  /** Enable screen-space Contact Shadows for fine close-range crevice grounding (ADR-0020). */
  contactShadowsEnabled?: boolean | undefined;
  /** Screen-space contact shadow ray length in world meters (default `0.42`). */
  contactShadowLength?: number | undefined;
  /** Contact shadow darkening strength `[0, 1]` (default `0.55`). */
  contactShadowIntensity?: number | undefined;
  /** Maximum camera depth distance where screen-space contact shadows apply (default `42`, ADR-0100). */
  contactShadowMaxDistance?: number | undefined;
  /** Base depth thickness tolerance for screen-space contact shadows in world units (default `0.14`, ADR-0100). */
  contactShadowThickness?: number | undefined;
  /** Shadow map square texture resolution (auto-linked to `QualityProfile.shadowMapSize`). */
  resolution: number;
  /** Orthographic half-extent in world units around `target`. */
  orthoExtent: number;
  near: number;
  far: number;
  bias: number;
  normalBias: number;
  pcfEnabled: boolean;
  readonly target: Vector3;
}

/** Extensible shadow strategy contract enabling drop-in CSM / Contact Shadow upgrades. */
export interface IShadowProjectionStrategy {
  readonly technique: ShadowTechnique;
  computeCascadeSplits(
    near: number,
    far: number,
    count: number,
    lambda?: number,
  ): ShadowCascadeSlice[];
  computeDirectionalMatrix(sunDirection: Vec3Like, shadows: ShadowConfig, out: Matrix4): Matrix4;
}

export interface SkyConfig {
  /** When present with a positive aspect and radius, takes precedence over seascape. */
  singularity?: SingularitySkyConfig | undefined;
  /** Omit both backdrops for the normal world-space sky dome (ADR-0076). */
  seascape?: SeascapeConfig | undefined;
  enabled: boolean;
  readonly zenithColor: ColorLike;
  readonly horizonColor: ColorLike;
  readonly groundColor: ColorLike;
  intensity: number;
  /** Angular radius in radians of the procedural solar disc. */
  sunDiscSize: number;
  sunHaloIntensity: number;
  /** Enable ray-marched procedural volumetric clouds in `SKY_FRAGMENT_SHADER` (ADR-0022). */
  cloudsEnabled?: boolean | undefined;
  /** Cloud cover density threshold `[0, 1]` (default `0.48`). */
  cloudCoverage?: number | undefined;
  /** Cloud optical extinction & contrast `[0.1, 2.5]` (default `0.95`). */
  cloudDensity?: number | undefined;
  /** Wind drift multiplier `[0, 3]` (default `0.45`). */
  cloudSpeed?: number | undefined;
  /** Elapsed cloud animation time in seconds. */
  cloudTime?: number | undefined;
  /** World-space drifting cloud shadow attenuation on directional sunlight `[0, 1]` (default `0`). */
  cloudShadowStrength?: number | undefined;
}

/**
 * Generic world-space XZ planar lighting modulation and tactical highlight overlay mask (ADR-0013).
 * Channel convention: `R` = illumination/visibility `[0, 1]`, `G` = primary highlight `[0, 1]`, `B` = accent `[0, 1]`.
 */
export interface WorldOverlayConfig {
  enabled: boolean;
  texture: TextureHandle | null;
  minX: number;
  minZ: number;
  sizeX: number;
  sizeZ: number;
  minBrightness: number;
  desaturation: number;
  readonly unseenTint: { r: number; g: number; b: number; a: number };
  readonly highlightColor: { r: number; g: number; b: number; a: number };
  readonly accentColor: { r: number; g: number; b: number; a: number };
}

export interface RenderEnvironment {
  readonly clearColor: ColorLike;
  readonly ambient: AmbientLightData;
  readonly sun: DirectionalLightData;
  readonly pointLights: PointLightData[];
  readonly spotLights: SpotLightData[];
  readonly rectAreaLights?: RectAreaLightData[] | undefined;
  readonly shadows: ShadowConfig;
  readonly sky: SkyConfig;
  readonly postProcess: PostProcessConfig;
  readonly refraction: RefractionConfig;
  readonly ssr: SsrConfig;
  readonly gtao: GtaoConfig;
  readonly volumetricFog: VolumetricFogConfig;
  readonly taa: TaaConfig;
  readonly gi: LightProbeGiConfig;
  readonly underwater: UnderwaterConfig;
  readonly worldOverlay: WorldOverlayConfig;
  /** Global wind field & localized radial gust impulses for grass and dynamic trees (ADR-0023). */
  readonly wind: WindConfig;
  /** Optional fragment debug visualization mode (`'none' | 'normals' | 'depth'`). */
  debugViewMode?: DebugViewMode | undefined;
}

export function createPointLight(
  position: Vec3Like,
  color: ColorLike,
  intensity: number = 6,
  range: number = 12,
  id?: string,
): PointLightData {
  return {
    id,
    position: new Vector3().copy(position),
    color: { r: color.r, g: color.g, b: color.b, a: color.a },
    intensity,
    range: Math.max(0.1, range),
    enabled: true,
  };
}

export function createSpotLight(
  position: Vec3Like,
  direction: Vec3Like,
  color: ColorLike,
  intensity: number = 10,
  range: number = 16,
  innerConeAngle: number = 0.32,
  outerConeAngle: number = 0.62,
  id?: string,
): SpotLightData {
  const dir = new Vector3().copy(direction);
  if (dir.lengthSq() > 1e-6) dir.normalize();
  else dir.set(0, -1, 0);
  const inner = Math.max(0.02, Math.min(Math.PI * 0.48, innerConeAngle));
  const outer = Math.max(inner + 0.02, Math.min(Math.PI * 0.49, outerConeAngle));
  return {
    id,
    position: new Vector3().copy(position),
    direction: dir,
    color: { r: color.r, g: color.g, b: color.b, a: color.a },
    intensity,
    range: Math.max(0.1, range),
    innerConeAngle: inner,
    outerConeAngle: outer,
    enabled: true,
  };
}

export function createDefaultPostProcessConfig(): PostProcessConfig {
  return {
    enabled: true,
    toneMapping: 'aces',
    exposure: 1.05,
    gamma: 2.2,
    contrast: 1.04,
    saturation: 1.06,
    vignette: 0.16,
    bloomEnabled: true,
    bloomThreshold: 1.05,
    bloomIntensity: 0.48,
    bloomRadius: 1.35,
    fxaaEnabled: true,
    chromaticAberration: 0,
    filmGrain: 0,
    grainTime: 0,
    temperature: 0,
    tint: 0,
    dofEnabled: false,
    dofFocusDistance: 10,
    dofFocusRange: 4.5,
    dofMaxBlur: 6,
    msaaSamples: 1,
  };
}

export function createDefaultSkyConfig(): SkyConfig {
  return {
    enabled: false,
    zenithColor: { r: 0.12, g: 0.34, b: 0.78, a: 1 },
    horizonColor: { r: 0.62, g: 0.78, b: 0.94, a: 1 },
    groundColor: { r: 0.14, g: 0.16, b: 0.19, a: 1 },
    intensity: 1.0,
    sunDiscSize: 0.036,
    sunHaloIntensity: 0.85,
    cloudsEnabled: false,
    cloudCoverage: 0.48,
    cloudDensity: 0.95,
    cloudSpeed: 0.45,
    cloudTime: 0,
    cloudShadowStrength: 0,
  };
}

export function createDefaultWorldOverlayConfig(): WorldOverlayConfig {
  return {
    enabled: false,
    texture: null,
    minX: -24,
    minZ: -24,
    sizeX: 48,
    sizeZ: 48,
    minBrightness: 0.16,
    desaturation: 0.62,
    unseenTint: { r: 0.06, g: 0.1, b: 0.18, a: 1 },
    highlightColor: { r: 0.32, g: 0.86, b: 1.0, a: 1 },
    accentColor: { r: 1.0, g: 0.78, b: 0.28, a: 1 },
  };
}

export function createDefaultEnvironment(): RenderEnvironment {
  return {
    clearColor: { r: 0.06, g: 0.08, b: 0.12, a: 1 },
    ambient: {
      skyColor: { r: 0.62, g: 0.78, b: 0.98, a: 1 },
      groundColor: { r: 0.22, g: 0.19, b: 0.17, a: 1 },
      intensity: 0.45,
      iblIntensity: 0.85,
    },
    sun: {
      direction: { x: 0.55, y: 0.82, z: 0.35 },
      color: { r: 1.0, g: 0.96, b: 0.9, a: 1 },
      intensity: 2.4,
      castShadow: true,
    },
    pointLights: [],
    spotLights: [],
    rectAreaLights: [],
    shadows: {
      enabled: true,
      resolution: 1024,
      orthoExtent: 8.5,
      near: 0.5,
      far: 32,
      bias: 0.0012,
      normalBias: 0.025,
      pcfEnabled: true,
      technique: 'single-map',
      cascadeCount: 3,
      cascadeLambda: 0.65,
      csmMaxDistance: 65,
      csmBlendFraction: 0.14,
      contactShadowsEnabled: false,
      contactShadowLength: 0.42,
      contactShadowIntensity: 0.55,
      contactShadowMaxDistance: 42,
      contactShadowThickness: 0.14,
      target: new Vector3(0, 0.5, 0),
    },
    sky: createDefaultSkyConfig(),
    postProcess: createDefaultPostProcessConfig(),
    refraction: { enabled: true, quality: 'full', sceneColorPyramidEnabled: true },
    ssr: createDefaultSsrConfig(),
    gtao: createDefaultGtaoConfig(),
    volumetricFog: createDefaultVolumetricFogConfig(),
    taa: createDefaultTaaConfig(),
    gi: createDefaultLightProbeGiConfig(),
    underwater: createDefaultUnderwaterConfig(),
    worldOverlay: createDefaultWorldOverlayConfig(),
    wind: createDefaultWindConfig(),
    debugViewMode: 'none',
  };
}

const sLightDir = new Vector3();
const sLightEye = new Vector3();
const sLightUp = new Vector3();
const sLightView = new Matrix4();
const sLightProj = new Matrix4();

/**
 * Compute texel-snapped orthographic directional light ViewProjection matrix (WebGL2 `[-1, 1]`).
 */
export function computeDirectionalShadowMatrix(
  sunDirection: Vec3Like,
  shadows: ShadowConfig,
  outLightVP: Matrix4,
): Matrix4 {
  sLightDir.copy(sunDirection).normalize();
  const dist = (shadows.far - shadows.near) * 0.5 + shadows.near;
  sLightEye.set(
    shadows.target.x + sLightDir.x * dist,
    shadows.target.y + sLightDir.y * dist,
    shadows.target.z + sLightDir.z * dist,
  );
  if (Math.abs(sLightDir.y) > 0.98) {
    sLightUp.set(0, 0, 1);
  } else {
    sLightUp.set(0, 1, 0);
  }

  sLightView.lookAt(sLightEye, shadows.target, sLightUp);
  const ext = shadows.orthoExtent;
  sLightProj.orthographic(-ext, ext, -ext, ext, shadows.near, shadows.far, 'minus-one-to-one');
  outLightVP.multiplyMatrices(sLightProj, sLightView);

  // Snap shadow origin to shadow-map texel grid to prevent shimmering during movement
  if (shadows.resolution > 0) {
    const halfRes = shadows.resolution * 0.5;
    const e = outLightVP.elements;
    const sx = (e[12] ?? 0) * halfRes;
    const sy = (e[13] ?? 0) * halfRes;
    e[12] = (e[12] ?? 0) + (Math.round(sx) - sx) / halfRes;
    e[13] = (e[13] ?? 0) + (Math.round(sy) - sy) / halfRes;
  }

  return outLightVP;
}

/**
 * Practical Split Scheme (PSSM) combining logarithmic and linear depth partitions for Cascaded Shadow Maps.
 */
export function computeShadowCascadeSplits(
  near: number,
  far: number,
  cascadeCount: number = 3,
  lambda: number = 0.65,
): ShadowCascadeSlice[] {
  const count = Math.max(1, Math.min(4, Math.floor(cascadeCount)));
  const n = Math.max(1e-3, near);
  const f = Math.max(n + 1e-2, far);
  const ratio = f / n;
  const range = f - n;
  const slices: ShadowCascadeSlice[] = [];
  let prev = n;

  for (let i = 1; i <= count; i++) {
    const p = i / count;
    const logSplit = n * Math.pow(ratio, p);
    const uniformSplit = n + range * p;
    const split = i === count ? f : lambda * logSplit + (1 - lambda) * uniformSplit;
    slices.push({ near: prev, far: split, splitDepth: split });
    prev = split;
  }
  return slices;
}
