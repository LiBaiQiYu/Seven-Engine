import { LIGHT_PROBE_GI_CHUNK } from './gi-shader-chunk';
import { LIGHTS_UBO_CHUNK } from './gl-lights-ubo';
import { VOXEL_IBL_CHUNK } from './gl-texture3d';
import { PARALLAX_OCCLUSION_CHUNK } from './parallax-chunk';
import { STYLIZED_PBR_CHUNK } from './stylized-pbr-chunk';
import {
  NORMAL_PERTURB_CHUNK,
  OCT_NORMAL_CHUNK,
  OUTPUT_ENCODING_CHUNK,
  PBR_BRDF_CHUNK,
  SHADOW_SAMPLING_CHUNK,
  WET_PUDDLE_CHUNK,
  WORLD_OVERLAY_CHUNK,
} from './shader-chunks';
import { SURFACE_FX_CHUNK } from './surface-fx-chunk';
import { PBR_EXT_CHUNK } from './pbr-ext-chunk';
import { CLIPPING_PLANES_CHUNK } from './gl-clipping';

/**
 * GLSL ES 3.00 Cook-Torrance Metallic-Roughness PBR Fragment Shader with:
 * - Normal mapping, directional PCF shadows, 4 point lights, analytic IBL, world overlay
 * - Wetness & procedural rain-puddle darkening/smoothing (ADR-0018)
 * - Dual-target MRT output (`location = 0` HDR color, `location = 1` octahedral normal + roughness + SSR mask)
 */
export const PBR_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec3 v_worldPos;
in vec3 v_worldNormal;
in vec2 v_uv;
in vec2 v_uv1;
in vec4 v_worldTangent;
in vec4 v_shadowCoord;
in float v_localY;
in vec4 v_instanceColor;
in vec4 v_instanceEmissive;

uniform vec4 u_baseColor;
uniform vec3 u_emissive;
uniform float u_alphaCutoff;
uniform float u_metallic;
uniform float u_roughness;
uniform float u_normalScale;
uniform float u_occlusionStrength;
uniform float u_wetness;
uniform float u_wetPuddleScale;
uniform float u_ssrIntensity;

uniform int u_hasBaseColorMap;
uniform int u_baseColorIsSrgb;
uniform sampler2D u_baseColorMap;
uniform int u_hasAlphaMap;
uniform sampler2D u_alphaMap;
uniform int u_hasNormalMap;
uniform sampler2D u_normalMap;
uniform int u_hasMetallicRoughnessMap;
uniform sampler2D u_metallicRoughnessMap;
uniform int u_hasOcclusionMap;
uniform sampler2D u_occlusionMap;
uniform int u_hasEmissiveMap;
uniform int u_emissiveIsSrgb;
uniform sampler2D u_emissiveMap;
uniform int u_isShadowOnly;

uniform vec3 u_cameraPos;
uniform vec3 u_ambientSky;
uniform vec3 u_ambientGround;
uniform float u_ambientIntensity;
uniform float u_iblIntensity;
uniform vec3 u_sunDir;
uniform vec3 u_sunColor;
uniform float u_sunIntensity;

uniform int u_shadowEnabled;
uniform float u_shadowBias;
uniform float u_shadowNormalBias;
uniform int u_shadowPcf;
uniform sampler2D u_shadowMap;
uniform int u_csmCascadeCount;
uniform mat4 u_csmMatrices[4];
uniform vec4 u_csmSplits;
uniform float u_csmBlendFraction;
uniform vec4 u_viewRow2;

uniform int u_applyOutputEncoding;
uniform int u_toneMappingMode;
uniform float u_exposure;
uniform float u_gamma;
uniform int u_debugViewMode;
uniform float u_cameraFar;

uniform int u_hasEnvMap;
uniform samplerCube u_envMap;
uniform sampler2D u_brdfLut;
uniform float u_envMaxMip;
uniform float u_envRotation;
uniform int u_envMultiScatter;
uniform int u_hasIrradianceSh;
uniform vec3 u_irradianceSh[9];
uniform vec4 u_ext[8];

layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outSurface;
${NORMAL_PERTURB_CHUNK}
${OCT_NORMAL_CHUNK}
${WET_PUDDLE_CHUNK}
${SHADOW_SAMPLING_CHUNK}
${PBR_BRDF_CHUNK}
${WORLD_OVERLAY_CHUNK}
${LIGHT_PROBE_GI_CHUNK}
${SURFACE_FX_CHUNK}
${PBR_EXT_CHUNK}
${LIGHTS_UBO_CHUNK}
${VOXEL_IBL_CHUNK}
${PARALLAX_OCCLUSION_CHUNK}
${OUTPUT_ENCODING_CHUNK}
${STYLIZED_PBR_CHUNK}
${CLIPPING_PLANES_CHUNK}
/*__URE_EXT_FS_HEADER__*/
vec3 rotateEnvY(vec3 v, float a) {
  float c = cos(a), s = sin(a);
  return vec3(c * v.x + s * v.z, v.y, -s * v.x + c * v.z);
}
vec3 evalEnvIrradianceSh(vec3 n) {
  vec3 c = u_irradianceSh[0] * 0.28209479
    + u_irradianceSh[1] * (0.48860251 * n.y)
    + u_irradianceSh[2] * (0.48860251 * n.z)
    + u_irradianceSh[3] * (0.48860251 * n.x)
    + u_irradianceSh[4] * (1.09254843 * n.x * n.y)
    + u_irradianceSh[5] * (1.09254843 * n.y * n.z)
    + u_irradianceSh[6] * (0.31539157 * (3.0 * n.z * n.z - 1.0))
    + u_irradianceSh[7] * (1.09254843 * n.x * n.z)
    + u_irradianceSh[8] * (0.54627422 * (n.x * n.x - n.y * n.y));
  return max(c, vec3(0.0));
}
void main() {
  if (isClippedByPlanes(v_worldPos)) discard;
  vec3 geomN = normalize(v_worldNormal);
  if (!gl_FrontFacing) geomN = -geomN;
  float alphaFloor = specularAlphaFloor(geomN);
  float dissolveEdge = 0.0;
  if (u_dissolveProgress > 0.001) {
    float dn = sfxFbm3(v_worldPos * u_dissolveNoiseScale);
    if (dn < u_dissolveProgress) discard;
    dissolveEdge = 1.0 - smoothstep(0.0, max(u_dissolveEdgeWidth, 0.005), dn - u_dissolveProgress);
  }

  vec3 V = normalize(u_cameraPos - v_worldPos);
  vec3 sunL = normalize(u_sunDir);
  float wetMask = evaluateWetPuddleMask(v_worldPos, geomN, u_wetness, u_wetPuddleScale);

  bool useTriplanar = u_stylizedTriplanarScale > 0.001;
  PomResult pom = PomResult(v_uv, geomN, 1.0, 1.0, 1.0);
  if (!useTriplanar) {
    pom = evaluateParallaxOcclusion(v_worldPos, geomN, v_uv, V, sunL, wetMask);
  }
  vec2 uv = pom.uv;

  vec4 albedo;
  if (u_hasBaseColorMap == 1) {
    if (useTriplanar) {
      vec4 tri = sampleTriplanarSrgb(u_baseColorMap, v_worldPos, geomN, u_stylizedTriplanarScale);
      albedo = vec4(u_baseColor.rgb * tri.rgb, u_baseColor.a * tri.a);
    } else {
      vec4 texColor = texture(u_baseColorMap, uv);
      vec3 baseLin = u_baseColorIsSrgb == 1 ? texColor.rgb : srgbToLinear(texColor.rgb);
      albedo = vec4(u_baseColor.rgb * baseLin, u_baseColor.a * texColor.a);
    }
  } else {
    albedo = u_baseColor;
  }
  albedo *= v_instanceColor;
  if (u_hasAlphaMap == 1) {
    float aTex = useTriplanar
      ? sampleTriplanarLinear(u_alphaMap, v_worldPos, geomN, u_stylizedTriplanarScale).g
      : texture(u_alphaMap, uv).g;
    albedo.a *= aTex;
  }
  albedo.rgb = applyStylizedVerticalGradient(albedo.rgb, v_localY);
  if (u_alphaCutoff > 0.0 && albedo.a < u_alphaCutoff) {
    discard;
  }

  vec3 N = pom.detailNormal;
  if (u_hasNormalMap == 1) {
    if (useTriplanar) {
      N = perturbTriplanarNormal(u_normalMap, v_worldPos, geomN, u_stylizedTriplanarScale, u_normalScale);
    } else {
      // Parallax hits can jump across a crevice. Keep the mesh basis and mip footprint continuous.
      vec3 mapN = textureGrad(u_normalMap, uv, dFdx(v_uv), dFdy(v_uv)).xyz;
      N = perturbNormal(N, v_worldPos, v_uv, mapN, u_normalScale);
    }
  }
  if (u_debugViewMode == 1) {
    outColor = vec4(N * 0.5 + 0.5, albedo.a);
    outSurface = vec4(0.5, 0.5, 1.0, 0.0);
    return;
  }
  if (u_debugViewMode == 2) {
    float linD = clamp(length(u_cameraPos - v_worldPos) / max(u_cameraFar, 1.0), 0.0, 1.0);
    float vis = 1.0 - clamp(log(1.0 + linD * 24.0) / log(25.0), 0.0, 1.0);
    outColor = vec4(vec3(vis), albedo.a);
    outSurface = vec4(0.5, 0.5, 1.0, 0.0);
    return;
  }

  float metallic = u_metallic;
  float roughness = u_roughness;
  if (u_hasMetallicRoughnessMap == 1) {
    vec4 mr = useTriplanar
      ? sampleTriplanarLinear(u_metallicRoughnessMap, v_worldPos, geomN, u_stylizedTriplanarScale)
      : texture(u_metallicRoughnessMap, uv);
    roughness *= mr.g;
    metallic *= mr.b;
  }
  if (!useTriplanar && u_hasParallaxMap == 1 && u_parallaxScale > 0.0001) {
    // Recessed crevices stay slightly rougher while raised stone tops catch crisp highlights
    roughness = mix(min(roughness + 0.14, 1.0), max(roughness - 0.1, 0.08), pom.height);
    albedo.rgb *= mix(0.84, 1.06, pom.height);
  }
  metallic = clamp(metallic, 0.0, 1.0);
  roughness = clamp(roughness, 0.04, 1.0);

  // Rain wetness & procedural puddle darkening + mirror-smooth level normal flattening
  if (wetMask > 0.001) {
    float porousDark = mix(1.0, 0.54, wetMask * (1.0 - metallic));
    albedo.rgb *= porousDark;
    roughness = mix(roughness, 0.042, smoothstep(0.18, 0.88, wetMask));
    float puddleFlat = smoothstep(0.5, 0.9, wetMask);
    N = normalize(mix(N, vec3(0.0, 1.0, 0.0), puddleFlat * 0.85));
  }

  float ao = pom.cavityAo;
  if (u_hasOcclusionMap == 1) {
    float occVal = useTriplanar
      ? sampleTriplanarLinear(u_occlusionMap, v_worldPos, geomN, u_stylizedTriplanarScale).r
      : texture(u_occlusionMap, uv).r;
    ao *= mix(1.0, occVal, u_occlusionStrength);
  }

  vec3 F0 = mix(vec3(mix(0.04, 0.075, wetMask)), albedo.rgb, metallic);

  float geomNdotL = max(dot(geomN, sunL), 0.0);
  float shadow = 1.0;
  if (u_shadowEnabled == 1) {
    if (u_csmCascadeCount > 1) {
      float viewZ = -dot(vec4(v_worldPos, 1.0), u_viewRow2);
      shadow = sampleCsmShadow(
        u_shadowMap,
        v_worldPos,
        geomN,
        u_shadowNormalBias,
        viewZ,
        u_csmMatrices,
        u_csmSplits,
        u_csmCascadeCount,
        u_csmBlendFraction,
        u_shadowBias,
        geomNdotL,
        u_shadowPcf
      );
    } else {
      shadow = sampleDirectionalShadow(u_shadowMap, v_shadowCoord, u_shadowBias, geomNdotL, u_shadowPcf);
    }
  }
  shadow *= evaluateWorldCloudShadow(v_worldPos, sunL) * pom.selfShadow;
  if (u_isShadowOnly == 1) {
    vec3 col = u_applyOutputEncoding == 1
      ? applyToneMappingAndGamma(u_baseColor.rgb, u_toneMappingMode, u_exposure, u_gamma)
      : u_baseColor.rgb;
    outColor = vec4(col, (1.0 - shadow) * u_baseColor.a);
    outSurface = vec4(encodeOctNormal(geomN), 1.0, 0.0);
    return;
  }

  vec3 extEmissive = vec3(0.0);
  /*__URE_EXT_FS_HOOK__*/
  vec3 sunRadiance = u_sunColor * (u_sunIntensity * shadow);
  float directRough = filterDirectRoughness(roughness, alphaFloor);
  vec3 Lo = evaluateDirectPbr(
    N,
    V,
    sunL,
    sunRadiance,
    albedo.rgb,
    metallic,
    directRough,
    F0
  );
  Lo += evaluateSubsurfaceBounce(N, V, sunL, sunRadiance, albedo.rgb);
  Lo += evaluateClearcoatDirect(N, V, sunL, sunRadiance, alphaFloor);
  Lo += evaluateDynamicLights(v_worldPos, N, V, albedo.rgb, metallic, directRough, F0, true);
  Lo += evaluatePbrExtensions(v_worldPos, N, V, sunL, sunRadiance, u_hasTangent == 1 ? v_worldTangent.xyz : vec3(0.0), albedo.rgb, directRough, metallic);

  vec2 voxelVis = evaluateVoxelIblOcclusion(v_worldPos, N, reflect(-V, N));
  vec3 ambient = vec3(0.0);
  if (u_hasEnvMap == 1) {
    float NdotV = max(dot(N, V), 0.001);
    vec3 Nrot = rotateEnvY(N, u_envRotation);
    vec3 Rrot = rotateEnvY(specularDominantDir(N, reflect(-V, N), roughness), u_envRotation);
    vec2 brdf = texture(u_brdfLut, vec2(clamp(NdotV, 0.001, 0.999), clamp(roughness, 0.001, 0.999))).rg;
    vec3 Fss = F0 * brdf.x + brdf.y;
    float Ess = brdf.x + brdf.y;
    float Ems = max(1.0 - Ess, 0.0);
    vec3 Favg = F0 + (vec3(1.0) - F0) / 21.0;
    vec3 Fms = (Fss * Favg) / max(vec3(1.0) - Favg * Ems, vec3(1e-4));
    vec3 FmsEms = u_envMultiScatter == 1 ? (Fms * Ems) : vec3(0.0);
    vec3 prefiltered = textureLod(u_envMap, Rrot, roughness * u_envMaxMip).rgb;
    vec3 envIrr = u_hasIrradianceSh == 1
      ? evalEnvIrradianceSh(Nrot)
      : mix(u_ambientGround, u_ambientSky, N.y * 0.5 + 0.5);
    vec3 multiIrr = u_hasIrradianceSh == 1 ? envIrr : prefiltered;
    vec3 specIbl = (prefiltered * Fss + multiIrr * FmsEms) * (u_iblIntensity * voxelVis.y);
    vec3 kS = clamp(Fss + FmsEms, vec3(0.0), vec3(1.0));
    vec3 diffIbl = (vec3(1.0) - kS) * (1.0 - metallic) * albedo.rgb * (envIrr * u_ambientIntensity * voxelVis.x);
    ambient = (diffIbl + specIbl) * ao;
  } else if (u_giEnabled == 1) {
    float giSkyVis = 1.0;
    vec3 giIrr = sampleLightProbeGi(v_worldPos, N, giSkyVis);
    float specOccl = mix(1.0, giSkyVis, u_giSpecOcclusion) * voxelVis.y;
    vec3 specOnly = evaluateAnalyticIbl(
      N,
      V,
      sunL,
      u_sunColor,
      u_ambientSky,
      u_ambientGround,
      0.0,
      u_iblIntensity * specOccl,
      albedo.rgb,
      metallic,
      roughness,
      F0,
      ao
    );
    float NdotV = max(dot(N, V), 0.001);
    float fDielGi = fresnelSchlickRoughness(NdotV, vec3(0.04), roughness).r;
    float kDgi = (1.0 - fDielGi) * (1.0 - metallic);
    ambient = kDgi * albedo.rgb * (giIrr * voxelVis.x) * ao + specOnly;
  } else {
    ambient = evaluateAnalyticIbl(
      N,
      V,
      sunL,
      u_sunColor,
      u_ambientSky,
      u_ambientGround,
      u_ambientIntensity * voxelVis.x,
      u_iblIntensity * voxelVis.y,
      albedo.rgb,
      metallic,
      roughness,
      F0,
      ao
    );
  }

  ambient += evaluateClearcoatIbl(N, V, u_ambientSky, u_ambientGround, u_iblIntensity, ao);
  Lo += evaluateStylizedRimAndHighlight(N, V);

  vec3 emissiveRaw = u_hasEmissiveMap == 1 ? texture(u_emissiveMap, uv).rgb : vec3(1.0);
  vec3 emissiveTex = u_hasEmissiveMap == 1 && u_emissiveIsSrgb == 0 ? srgbToLinear(emissiveRaw) : emissiveRaw;
  vec3 emissiveTerm = u_emissive * emissiveTex + v_instanceEmissive.rgb * v_instanceEmissive.a + extEmissive + u_dissolveEdgeColor * (u_dissolveEdgeIntensity * dissolveEdge * dissolveEdge);
  vec3 color = applyWorldOverlay(ambient + Lo + emissiveTerm, v_worldPos);

  float outAlpha = albedo.a;
  if (u_hologramStrength > 0.001) {
    float ndv = clamp(dot(N, V), 0.0, 1.0);
    float rim = pow(1.0 - ndv, 2.2);
    float scan = 0.5 + 0.5 * sin(v_worldPos.y * u_hologramScanDensity - u_hologramPhase * 7.5);
    float band = 0.72 + 0.28 * sin(v_worldPos.y * 4.2 + u_hologramPhase * 2.2);
    float flicker = 0.92 + 0.08 * sin(u_hologramPhase * 29.0);
    vec3 holoCol = u_hologramColor * ((0.38 + 2.15 * rim + 0.58 * pow(scan, 3.0)) * band * flicker);
    color = mix(color, holoCol, u_hologramStrength);
    outAlpha = mix(outAlpha, clamp(0.24 + rim * 0.68 + scan * 0.16, 0.18, 0.96), u_hologramStrength);
  }

  if (u_applyOutputEncoding == 1) {
    color = applyToneMappingAndGamma(color, u_toneMappingMode, u_exposure, u_gamma);
  }
  // Bound the final attachment value, never the GGX density.
  outColor = vec4(min(color, vec3(65504.0)), outAlpha);

  // Pack world normal (octahedral), effective roughness, and SSR F0/reflectivity mask into ATTACHMENT1
  float emissiveLuma = dot(emissiveTerm, vec3(0.3, 0.59, 0.11));
  float baseRefl = mix(0.06, 0.96, metallic);
  float wetRefl = max(baseRefl, wetMask * 0.42);
  float ssrMask = u_ssrIntensity <= 0.001 || emissiveLuma > 0.65
    ? 0.0
    : clamp(wetRefl * min(u_ssrIntensity, 1.5), 0.0, 1.0);
  outSurface = vec4(encodeOctNormal(N), roughness, ssrMask);
}
`;
