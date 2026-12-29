import { Color, type ColorLike, clamp } from '@ure/math';
import type { TextureHandle } from './handles';
import type {
  AlphaMode,
  BlendMode,
  CullMode,
  DepthCompare,
  RenderPipelineState,
} from './pipeline-state';
import {
  type StylizedMaterialParams,
  type TerrainSplatParams,
  createStylizedMaterialParams,
  createTerrainSplatParams,
} from './material-stylized';
import {
  type DissolveParams,
  type HologramParams,
  type ParallaxParams,
  type SubsurfaceParams,
  createDissolveParams,
  createHologramParams,
  createParallaxParams,
  createSubsurfaceParams,
} from './surface-fx';
import { type WaterMaterialParams, createDefaultWaterMaterialParams } from './water-params';
import { type FoliageWindParams, createFoliageWindParams } from './wind-grass';
import type { MaterialShaderExtension } from './shader-extension';
import { type ClippingPlane, cloneClippingPlanes } from './clipping';
import { buildClonedMaterialOptions, buildShadowMaterialOptions } from './material-clone';
import { type CoreMaterial, coreMaterialToMaterialOptions } from './core-material';
import type {
  DistortionMode,
  MaterialExtensionToken,
  MaterialOptions,
  MaterialShadingModel,
  RefractionStyle,
} from './material-types';

export type {
  DistortionMode,
  MaterialExtensionToken,
  MaterialOptions,
  MaterialShadingModel,
  RefractionStyle,
};

/** Create a typed per-instance `Material` extension token with an explicit deep-clone function. */
export function createMaterialExtensionToken<T>(
  key: string,
  clone: (value: T) => T,
): MaterialExtensionToken<T> {
  return { key, clone };
}

interface StoredMaterialExtension {
  readonly value: unknown;
  readonly clone: (value: unknown) => unknown;
}

export class Material {
  public readonly id: string;
  public name: string;
  public shadingModel: MaterialShadingModel;
  public alphaMode: AlphaMode;
  public blendMode: BlendMode;
  public alphaCutoff: number;
  public alphaToCoverage: boolean;
  public cullMode: CullMode;
  public depthTest: boolean;
  public depthWrite: boolean;
  public depthCompare: DepthCompare;

  public readonly baseColor: Color;
  public baseColorTexture: TextureHandle | null;
  public metallic: number;
  public roughness: number;
  public metallicRoughnessTexture: TextureHandle | null;
  public normalTexture: TextureHandle | null;
  public normalScale: number;
  public occlusionTexture: TextureHandle | null;
  public occlusionStrength: number;
  public readonly emissiveColor: Color;
  public emissiveTexture: TextureHandle | null;
  public specularStrength: number;
  public shininess: number;
  public castShadow: boolean;
  public receiveShadow: boolean;
  public uvScale: [number, number];
  public uvOffset: [number, number];
  public polygonOffsetFactor: number;
  public polygonOffsetUnits: number;
  public transmission: number;
  public ior: number;
  public refractionThickness: number;
  public chromaticDispersion: number;
  public readonly fresnelRimColor: Color;
  public fresnelRimIntensity: number;
  public fresnelPower: number;
  public readonly refractionTint: Color;
  public refractionDepthPrePass: boolean;
  public refractionStyle: RefractionStyle;
  public refractionPhase: number;
  public refractionWaveScale: number;
  public refractionWaveStrength: number;
  public depthAbsorption: number;
  public intersectionEdgeWidth: number;
  public readonly intersectionEdgeColor: Color;
  public intersectionEdgeIntensity: number;
  public distortionMode: DistortionMode;
  public distortionNoiseScale: number;
  public distortionStrength: number;
  public distortionSwirl: number;
  public distortionHorizonRadius: number;
  public readonly distortionRingColor: Color;
  public distortionRingIntensity: number;
  public distortionChromatic: number;
  public distortionPhase: number;
  public water: WaterMaterialParams | null;
  public wetness: number;
  public wetPuddleScale: number;
  public ssrIntensity: number;
  public subsurface: SubsurfaceParams | null;
  public dissolve: DissolveParams | null;
  public hologram: HologramParams | null;
  public foliageWind: FoliageWindParams | null;
  public parallax: ParallaxParams | null;
  public stylized: StylizedMaterialParams | null;
  public terrainSplat: TerrainSplatParams | null;
  public readonly sheenColor: Color;
  public sheenRoughness: number;
  public iridescence: number;
  public iridescenceIor: number;
  public anisotropy: number;
  public anisotropyRotation: number;
  public shaderExtension: MaterialShaderExtension | null;
  public clippingPlanes: ClippingPlane[] | null;
  public clipShadows: boolean;
  public wireframe: boolean;
  public alphaMap: TextureHandle | null;
  public useVertexAlpha: boolean;
  private readonly extensions = new Map<string, StoredMaterialExtension>();

  public constructor(options: MaterialOptions) {
    this.id = options.id;
    this.name = options.name ?? options.id;
    this.shadingModel = options.shadingModel ?? 'pbr';
    const shadowOnly = this.shadingModel === 'shadow-only';
    this.alphaMode = options.alphaMode ?? (shadowOnly ? 'blend' : 'opaque');
    this.blendMode = options.blendMode ?? 'alpha';
    this.alphaCutoff = options.alphaCutoff ?? 0.5;
    this.alphaToCoverage = options.alphaToCoverage ?? false;
    this.cullMode = options.doubleSided === true ? 'none' : (options.cullMode ?? 'back');
    this.depthTest = options.depthTest ?? true;
    this.depthWrite = options.depthWrite ?? (shadowOnly ? false : this.alphaMode !== 'blend');
    this.depthCompare = options.depthCompare ?? 'less';

    const defaultBase = shadowOnly ? { r: 0, g: 0, b: 0, a: 0.45 } : Color.WHITE;
    this.baseColor = new Color().copy(options.baseColor ?? defaultBase);
    this.baseColorTexture = options.baseColorTexture ?? null;
    this.metallic = clamp(options.metallic ?? 0.0, 0, 1);
    this.roughness = clamp(options.roughness ?? 0.5, 0.04, 1);
    this.metallicRoughnessTexture = options.metallicRoughnessTexture ?? null;
    this.normalTexture = options.normalTexture ?? null;
    this.normalScale = options.normalScale ?? 1.0;
    this.occlusionTexture = options.occlusionTexture ?? null;
    this.occlusionStrength = clamp(options.occlusionStrength ?? 1.0, 0, 1);
    this.emissiveColor = new Color().copy(options.emissiveColor ?? Color.BLACK);
    this.emissiveTexture = options.emissiveTexture ?? null;
    this.specularStrength = options.specularStrength ?? 0.25;
    this.shininess = options.shininess ?? 32;
    this.castShadow = options.castShadow ?? (shadowOnly ? false : this.alphaMode !== 'blend');
    this.receiveShadow = options.receiveShadow ?? true;
    this.uvScale = options.uvScale ? [options.uvScale[0], options.uvScale[1]] : [1, 1];
    this.uvOffset = options.uvOffset ? [options.uvOffset[0], options.uvOffset[1]] : [0, 0];
    this.polygonOffsetFactor = options.polygonOffsetFactor ?? 0;
    this.polygonOffsetUnits = options.polygonOffsetUnits ?? 0;
    this.transmission = clamp(options.transmission ?? 0, 0, 1);
    this.ior = clamp(options.ior ?? 1.22, 1.0, 2.4);
    this.refractionThickness = clamp(options.refractionThickness ?? 0.45, 0, 2);
    this.chromaticDispersion = clamp(options.chromaticDispersion ?? 0.32, 0, 1);
    this.fresnelRimColor = new Color().copy(
      options.fresnelRimColor ?? { r: 0.52, g: 0.88, b: 1.0, a: 1 },
    );
    this.fresnelRimIntensity = clamp(options.fresnelRimIntensity ?? 0.75, 0, 3);
    this.fresnelPower = clamp(options.fresnelPower ?? 3.0, 1, 8);
    this.refractionTint = new Color().copy(
      options.refractionTint ?? { r: 0.92, g: 0.97, b: 1.0, a: 1 },
    );
    this.refractionDepthPrePass = options.refractionDepthPrePass ?? true;
    this.refractionStyle = options.refractionStyle ?? 'lens';
    this.refractionPhase = options.refractionPhase ?? 0;
    this.refractionWaveScale = clamp(options.refractionWaveScale ?? 1.0, 0.05, 32);
    this.refractionWaveStrength = clamp(options.refractionWaveStrength ?? 0.35, 0, 1);
    this.depthAbsorption = clamp(options.depthAbsorption ?? 0, 0, 8);
    this.intersectionEdgeWidth = clamp(options.intersectionEdgeWidth ?? 0, 0, 4);
    this.intersectionEdgeColor = new Color().copy(
      options.intersectionEdgeColor ?? { r: 0.72, g: 0.94, b: 1.0, a: 1 },
    );
    this.intersectionEdgeIntensity = clamp(options.intersectionEdgeIntensity ?? 0, 0, 6);
    this.distortionMode = options.distortionMode ?? 'vortex';
    this.distortionNoiseScale = clamp(options.distortionNoiseScale ?? 1.0, 0.1, 16);
    this.distortionStrength = clamp(options.distortionStrength ?? 0.9, 0, 3);
    this.distortionSwirl = clamp(options.distortionSwirl ?? 2.2, -10, 10);
    this.distortionHorizonRadius = clamp(options.distortionHorizonRadius ?? 0.24, 0, 0.65);
    this.distortionRingColor = new Color().copy(
      options.distortionRingColor ?? { r: 0.48, g: 0.34, b: 1.0, a: 1 },
    );
    this.distortionRingIntensity = clamp(options.distortionRingIntensity ?? 2.4, 0, 8);
    this.distortionChromatic = clamp(options.distortionChromatic ?? 0.65, 0, 1);
    this.distortionPhase = options.distortionPhase ?? 0;
    this.water =
      this.shadingModel === 'water' || options.water
        ? createDefaultWaterMaterialParams(options.water)
        : null;
    this.wetness = clamp(options.wetness ?? 0, 0, 1);
    this.wetPuddleScale = clamp(options.wetPuddleScale ?? 0, 0, 16);
    this.ssrIntensity = clamp(options.ssrIntensity ?? 1.0, 0, 2);
    this.subsurface = options.subsurface ? createSubsurfaceParams(options.subsurface) : null;
    this.dissolve = options.dissolve ? createDissolveParams(options.dissolve) : null;
    this.hologram = options.hologram ? createHologramParams(options.hologram) : null;
    this.foliageWind = options.foliageWind ? createFoliageWindParams(options.foliageWind) : null;
    this.parallax = options.parallax ? createParallaxParams(options.parallax) : null;
    this.stylized = options.stylized ? createStylizedMaterialParams(options.stylized) : null;
    this.terrainSplat = options.terrainSplat
      ? createTerrainSplatParams(options.terrainSplat)
      : null;
    this.sheenColor = new Color().copy(options.sheenColor ?? Color.BLACK);
    this.sheenRoughness = clamp(options.sheenRoughness ?? 0.5, 0.04, 1);
    this.iridescence = clamp(options.iridescence ?? 0, 0, 1);
    this.iridescenceIor = clamp(options.iridescenceIor ?? 1.3, 1.0, 2.5);
    this.anisotropy = clamp(options.anisotropy ?? 0, 0, 1);
    this.anisotropyRotation = options.anisotropyRotation ?? 0;
    this.shaderExtension = options.shaderExtension ?? null;
    this.clippingPlanes = cloneClippingPlanes(options.clippingPlanes);
    this.clipShadows = options.clipShadows ?? true;
    this.wireframe = options.wireframe ?? false;
    this.alphaMap = options.alphaMap ?? null;
    this.useVertexAlpha = options.useVertexAlpha ?? false;
  }

  public setExtension<T>(token: MaterialExtensionToken<T>, value: T): this {
    this.extensions.set(token.key, {
      value,
      clone: token.clone as (v: unknown) => unknown,
    });
    return this;
  }

  public getExtension<T>(token: MaterialExtensionToken<T>): T | null {
    const entry = this.extensions.get(token.key);
    return entry ? (entry.value as T) : null;
  }

  public hasExtension<T>(token: MaterialExtensionToken<T>): boolean {
    return this.extensions.has(token.key);
  }

  public deleteExtension<T>(token: MaterialExtensionToken<T>): boolean {
    return this.extensions.delete(token.key);
  }

  public get isTerrainSplat(): boolean {
    return Boolean(
      this.terrainSplat &&
      this.terrainSplat.weightMap &&
      this.terrainSplat.albedoAtlas &&
      this.terrainSplat.normalHeightAtlas,
    );
  }

  public get isWater(): boolean {
    return this.shadingModel === 'water';
  }

  public get isDistortion(): boolean {
    return this.shadingModel === 'distortion';
  }

  public get isTransparent(): boolean {
    return (
      this.alphaMode === 'blend' &&
      this.transmission <= 0.001 &&
      !this.isDistortion &&
      !this.isWater
    );
  }

  public get isShadowOnly(): boolean {
    return this.shadingModel === 'shadow-only';
  }

  public get isRefractive(): boolean {
    return this.transmission > 0.001 && !this.isDistortion && !this.isWater && !this.isShadowOnly;
  }

  /** Deep-clone material properties (retaining opaque GPU texture handles) with optional overrides (ADR-0099). */
  public clone(idOrOverrides?: string | Partial<MaterialOptions>): Material {
    const cloned = new Material(buildClonedMaterialOptions(this, idOrOverrides));
    for (const [key, entry] of this.extensions) {
      cloned.extensions.set(key, { value: entry.clone(entry.value), clone: entry.clone });
    }
    return cloned;
  }

  public getPipelineState(): RenderPipelineState {
    return {
      depthTest: this.depthTest,
      depthWrite: this.depthWrite,
      depthCompare: this.depthCompare,
      cullMode: this.cullMode,
      blend: this.alphaMode === 'blend',
      blendMode: this.blendMode,
      ...(this.polygonOffsetFactor !== 0 || this.polygonOffsetUnits !== 0
        ? {
            polygonOffsetFactor: this.polygonOffsetFactor,
            polygonOffsetUnits: this.polygonOffsetUnits,
          }
        : {}),
      ...(this.alphaToCoverage ? { alphaToCoverage: true } : {}),
    };
  }
}

/** Create a transparent shadow-receiving catcher material (e.g. studio backdrop floor, ADR-0099). */
export function createShadowMaterial(
  id: string,
  opacity: number = 0.45,
  color: ColorLike = { r: 0, g: 0, b: 0, a: 1 },
): Material {
  return new Material(buildShadowMaterialOptions(id, opacity, color));
}

/** Promote a lightweight `CoreMaterial` into a Full `Material` with optional overrides (ADR-0143). */
export function promoteCoreMaterial(
  source: CoreMaterial,
  overrides?: Partial<MaterialOptions>,
): Material {
  return new Material({ ...coreMaterialToMaterialOptions(source), ...overrides });
}
