import { type ColorLike, clamp } from '@ure/math';
import type { MaterialOptions } from './material-types';
import { cloneShaderExtension } from './shader-extension';
import { cloneClippingPlanes } from './clipping';

function copyColor(c: ColorLike): ColorLike {
  return { r: c.r, g: c.g, b: c.b, a: c.a };
}

type DefinedOptions = {
  [
    K in keyof Omit<
      MaterialOptions,
      | 'doubleSided'
      | 'water'
      | 'subsurface'
      | 'dissolve'
      | 'hologram'
      | 'foliageWind'
      | 'parallax'
      | 'stylized'
      | 'terrainSplat'
      | 'feather'
      | 'shaderExtension'
      | 'clippingPlanes'
      | 'clipShadows'
      | 'wireframe'
      | 'alphaMap'
      | 'useVertexAlpha'
    >
  ]-?: Exclude<MaterialOptions[K], undefined>;
};

/** Build `MaterialOptions` cloning mutable fields of an existing `Material` with optional overrides (ADR-0099). */
export function buildClonedMaterialOptions(
  src: DefinedOptions & {
    readonly water: MaterialOptions['water'] | null;
    readonly subsurface: MaterialOptions['subsurface'] | null;
    readonly dissolve: MaterialOptions['dissolve'] | null;
    readonly hologram: MaterialOptions['hologram'] | null;
    readonly foliageWind: MaterialOptions['foliageWind'] | null;
    readonly parallax: MaterialOptions['parallax'] | null;
    readonly stylized: MaterialOptions['stylized'] | null;
    readonly terrainSplat: MaterialOptions['terrainSplat'] | null;
    readonly feather: MaterialOptions['feather'] | null;
    readonly shaderExtension: MaterialOptions['shaderExtension'] | null;
    readonly clippingPlanes: MaterialOptions['clippingPlanes'] | null;
    readonly clipShadows: boolean;
    readonly wireframe: boolean;
    readonly alphaMap: MaterialOptions['alphaMap'] | null;
    readonly useVertexAlpha: boolean;
  },
  idOrOverrides?: string | Partial<MaterialOptions>,
): MaterialOptions {
  const ov = typeof idOrOverrides === 'string' ? { id: idOrOverrides } : (idOrOverrides ?? {});
  return {
    id: ov.id ?? `${src.id}_clone`,
    name: ov.name ?? src.name,
    shadingModel: ov.shadingModel ?? src.shadingModel,
    alphaMode: ov.alphaMode ?? src.alphaMode,
    blendMode: ov.blendMode ?? src.blendMode,
    alphaCutoff: ov.alphaCutoff ?? src.alphaCutoff,
    alphaToCoverage: ov.alphaToCoverage ?? src.alphaToCoverage,
    cullMode: ov.doubleSided ? 'none' : (ov.cullMode ?? src.cullMode),
    depthTest: ov.depthTest ?? src.depthTest,
    depthWrite: ov.depthWrite ?? src.depthWrite,
    depthCompare: ov.depthCompare ?? src.depthCompare,
    baseColor: ov.baseColor ?? copyColor(src.baseColor),
    baseColorTexture:
      ov.baseColorTexture !== undefined ? ov.baseColorTexture : src.baseColorTexture,
    metallic: ov.metallic ?? src.metallic,
    roughness: ov.roughness ?? src.roughness,
    metallicRoughnessTexture:
      ov.metallicRoughnessTexture !== undefined
        ? ov.metallicRoughnessTexture
        : src.metallicRoughnessTexture,
    normalTexture: ov.normalTexture !== undefined ? ov.normalTexture : src.normalTexture,
    normalScale: ov.normalScale ?? src.normalScale,
    occlusionTexture:
      ov.occlusionTexture !== undefined ? ov.occlusionTexture : src.occlusionTexture,
    occlusionStrength: ov.occlusionStrength ?? src.occlusionStrength,
    emissiveColor: ov.emissiveColor ?? copyColor(src.emissiveColor),
    emissiveTexture: ov.emissiveTexture !== undefined ? ov.emissiveTexture : src.emissiveTexture,
    specularStrength: ov.specularStrength ?? src.specularStrength,
    shininess: ov.shininess ?? src.shininess,
    castShadow: ov.castShadow ?? src.castShadow,
    receiveShadow: ov.receiveShadow ?? src.receiveShadow,
    uvScale: ov.uvScale ?? [src.uvScale[0], src.uvScale[1]],
    uvOffset: ov.uvOffset ?? [src.uvOffset[0], src.uvOffset[1]],
    polygonOffsetFactor: ov.polygonOffsetFactor ?? src.polygonOffsetFactor,
    polygonOffsetUnits: ov.polygonOffsetUnits ?? src.polygonOffsetUnits,
    transmission: ov.transmission ?? src.transmission,
    ior: ov.ior ?? src.ior,
    refractionThickness: ov.refractionThickness ?? src.refractionThickness,
    chromaticDispersion: ov.chromaticDispersion ?? src.chromaticDispersion,
    fresnelRimColor: ov.fresnelRimColor ?? copyColor(src.fresnelRimColor),
    fresnelRimIntensity: ov.fresnelRimIntensity ?? src.fresnelRimIntensity,
    fresnelPower: ov.fresnelPower ?? src.fresnelPower,
    refractionTint: ov.refractionTint ?? copyColor(src.refractionTint),
    refractionDepthPrePass: ov.refractionDepthPrePass ?? src.refractionDepthPrePass,
    refractionStyle: ov.refractionStyle ?? src.refractionStyle,
    refractionPhase: ov.refractionPhase ?? src.refractionPhase,
    refractionWaveScale: ov.refractionWaveScale ?? src.refractionWaveScale,
    refractionWaveStrength: ov.refractionWaveStrength ?? src.refractionWaveStrength,
    depthAbsorption: ov.depthAbsorption ?? src.depthAbsorption,
    intersectionEdgeWidth: ov.intersectionEdgeWidth ?? src.intersectionEdgeWidth,
    intersectionEdgeColor: ov.intersectionEdgeColor ?? copyColor(src.intersectionEdgeColor),
    intersectionEdgeIntensity: ov.intersectionEdgeIntensity ?? src.intersectionEdgeIntensity,
    distortionMode: ov.distortionMode ?? src.distortionMode,
    distortionNoiseScale: ov.distortionNoiseScale ?? src.distortionNoiseScale,
    distortionStrength: ov.distortionStrength ?? src.distortionStrength,
    distortionSwirl: ov.distortionSwirl ?? src.distortionSwirl,
    distortionHorizonRadius: ov.distortionHorizonRadius ?? src.distortionHorizonRadius,
    distortionRingColor: ov.distortionRingColor ?? copyColor(src.distortionRingColor),
    distortionRingIntensity: ov.distortionRingIntensity ?? src.distortionRingIntensity,
    distortionChromatic: ov.distortionChromatic ?? src.distortionChromatic,
    distortionPhase: ov.distortionPhase ?? src.distortionPhase,
    water: ov.water ?? src.water ?? undefined,
    wetness: ov.wetness ?? src.wetness,
    wetPuddleScale: ov.wetPuddleScale ?? src.wetPuddleScale,
    ssrIntensity: ov.ssrIntensity ?? src.ssrIntensity,
    subsurface: ov.subsurface ?? src.subsurface ?? undefined,
    dissolve: ov.dissolve ?? src.dissolve ?? undefined,
    hologram: ov.hologram ?? src.hologram ?? undefined,
    foliageWind: ov.foliageWind ?? src.foliageWind ?? undefined,
    parallax: ov.parallax ?? src.parallax ?? undefined,
    stylized: ov.stylized ?? src.stylized ?? undefined,
    terrainSplat: ov.terrainSplat ?? src.terrainSplat ?? undefined,
    sheenColor: ov.sheenColor ?? copyColor(src.sheenColor),
    sheenRoughness: ov.sheenRoughness ?? src.sheenRoughness,
    iridescence: ov.iridescence ?? src.iridescence,
    iridescenceIor: ov.iridescenceIor ?? src.iridescenceIor,
    anisotropy: ov.anisotropy ?? src.anisotropy,
    anisotropyRotation: ov.anisotropyRotation ?? src.anisotropyRotation,
    feather: ov.feather ?? src.feather ?? undefined,
    shaderExtension:
      ov.shaderExtension !== undefined
        ? ov.shaderExtension
        : src.shaderExtension
          ? cloneShaderExtension(src.shaderExtension)
          : null,
    clippingPlanes:
      ov.clippingPlanes !== undefined
        ? cloneClippingPlanes(ov.clippingPlanes)
        : cloneClippingPlanes(src.clippingPlanes),
    clipShadows: ov.clipShadows ?? src.clipShadows,
    wireframe: ov.wireframe ?? src.wireframe,
    alphaMap: ov.alphaMap !== undefined ? ov.alphaMap : src.alphaMap,
    useVertexAlpha: ov.useVertexAlpha ?? src.useVertexAlpha,
  };
}

/** Build `MaterialOptions` for a transparent shadow-receiving catcher material (ADR-0099). */
export function buildShadowMaterialOptions(
  id: string,
  opacity: number = 0.45,
  color: ColorLike = { r: 0, g: 0, b: 0, a: 1 },
): MaterialOptions {
  return {
    id,
    shadingModel: 'shadow-only',
    baseColor: { r: color.r, g: color.g, b: color.b, a: clamp(opacity, 0, 1) },
    alphaMode: 'blend',
    depthWrite: false,
    castShadow: false,
    receiveShadow: true,
  };
}
