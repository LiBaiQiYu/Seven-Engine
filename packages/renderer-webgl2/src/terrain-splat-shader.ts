import { LIGHT_PROBE_GI_CHUNK } from './gi-shader-chunk';
import { LIGHTS_UBO_CHUNK } from './gl-lights-ubo';
import {
  OCT_NORMAL_CHUNK,
  OUTPUT_ENCODING_CHUNK,
  PBR_BRDF_CHUNK,
  SHADOW_SAMPLING_CHUNK,
  WET_PUDDLE_CHUNK,
  WORLD_OVERLAY_CHUNK,
} from './shader-chunks';
import { SURFACE_FX_CHUNK } from './surface-fx-chunk';
import { TERRAIN_POM_CHUNK } from './terrain-pom-chunk';
import { CLIPPING_PLANES_CHUNK } from './gl-clipping';

/**
 * GLSL ES 3.00 4-Layer Height-Blended Terrain Material Fragment Shader (ADR-0025):
 * - Seam-free 2×2 packed tileable Albedo + Normal/Roughness/Height atlases via continuous `textureGrad`
 * - Height-based material blending so moss/grass & dirt grow organically into flagstone cracks
 * - World-space Triplanar cliff rock projection eliminating vertical slope UV stretching
 * - Biome-masked Steep POM with directional sun self-shadows (carved stone pops, grass stays painterly soft)
 * - Large-scale painterly Macro Variation + optional Macro Biome Tint (`u_baseColorMap`)
 * - Full integration with 3-cascade CSM, World Cloud Shadows, L2 SH GI, Rain Puddles, WorldOverlay & MRT
 */
export const TERRAIN_SPLAT_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec3 v_worldPos;
in vec3 v_worldNormal;
in vec2 v_uv;
in vec4 v_shadowCoord;

uniform vec4 u_baseColor;
uniform vec3 u_emissive;
uniform float u_metallic;
uniform float u_roughness;
uniform float u_wetness;
uniform float u_wetPuddleScale;
uniform float u_ssrIntensity;

uniform int u_hasBaseColorMap;
uniform sampler2D u_baseColorMap;

uniform sampler2D u_splatWeightMap;
uniform sampler2D u_layerAlbedoAtlas;
uniform sampler2D u_layerNormalHeightAtlas;
uniform vec4 u_layerTileScales;
uniform vec2 u_layerTileAspect;
uniform vec4 u_layerPomWeights;
uniform vec4 u_layerNormalScales;
uniform float u_heightBlendContrast;
uniform int u_triplanarCliffLayer;
uniform float u_triplanarScale;
uniform vec2 u_cliffSlopeRange;
uniform float u_macroVariationStrength;
uniform float u_macroScale;
uniform float u_biomeTintStrength;
uniform float u_terrainPomScale;
uniform int u_terrainPomSteps;
uniform float u_terrainPomSelfShadow;
uniform float u_terrainPomCavity;
uniform vec3 u_shoreWetParams;
uniform int u_dualBiomeAtlas;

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

layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outSurface;
${OCT_NORMAL_CHUNK}
${WET_PUDDLE_CHUNK}
${SHADOW_SAMPLING_CHUNK}
${PBR_BRDF_CHUNK}
${WORLD_OVERLAY_CHUNK}
${LIGHT_PROBE_GI_CHUNK}
${SURFACE_FX_CHUNK}
${LIGHTS_UBO_CHUNK}
${OUTPUT_ENCODING_CHUNK}
${TERRAIN_POM_CHUNK}
${CLIPPING_PLANES_CHUNK}

void main() {
  if (isClippedByPlanes(v_worldPos)) discard;
  vec3 geomN = normalize(v_worldNormal);
  if (!gl_FrontFacing) geomN = -geomN;
  float alphaFloor = specularAlphaFloor(geomN);
  vec3 V = normalize(u_cameraPos - v_worldPos);
  vec3 sunL = normalize(u_sunDir);
  float wetMask = evaluateWetPuddleMask(v_worldPos, geomN, u_wetness, u_wetPuddleScale);

  vec2 baseDdx = dFdx(v_uv);
  vec2 baseDdy = dFdy(v_uv);
  vec4 baseTintSample = u_hasBaseColorMap == 1 ? texture(u_baseColorMap, v_uv) : vec4(0.5, 0.5, 0.5, 0.0);
  float biomeMix = u_dualBiomeAtlas == 1 ? clamp(baseTintSample.a, 0.0, 1.0) : 0.0;

  vec4 rawW = texture(u_splatWeightMap, v_uv);
  float rawSum = rawW.r + rawW.g + rawW.b + rawW.a;
  rawW = rawSum > 1e-4 ? rawW / rawSum : vec4(1.0, 0.0, 0.0, 0.0);

  // Steep slope mask (1 on cliffs, 0 on flat plazas/meadows; strict edge0 < edge1)
  float cliffFactor = 1.0 - smoothstep(u_cliffSlopeRange.x, u_cliffSlopeRange.y, geomN.y);

  // Scale-invariant L-infinity cotangent frame (eliminates float32 camera-distance underflow on large terrains)
  vec3 dp1 = dFdx(v_worldPos);
  vec3 dp2 = dFdy(v_worldPos);
  float scaleP = max(
    max(abs(dp1.x), max(abs(dp1.y), abs(dp1.z))),
    max(abs(dp2.x), max(abs(dp2.y), abs(dp2.z)))
  );
  float scaleUv = max(max(abs(baseDdx.x), abs(baseDdx.y)), max(abs(baseDdy.x), abs(baseDdy.y)));
  vec3 T = vec3(1.0, 0.0, 0.0);
  vec3 B = vec3(0.0, 0.0, 1.0);
  bool hasCotangent = false;
  if (scaleP > 1e-18 && scaleUv > 1e-18) {
    vec3 ndp1 = dp1 / scaleP;
    vec3 ndp2 = dp2 / scaleP;
    vec2 nduv1 = baseDdx / scaleUv;
    vec2 nduv2 = baseDdy / scaleUv;
    vec3 dp2perp = cross(ndp2, geomN);
    vec3 dp1perp = cross(geomN, ndp1);
    T = dp2perp * nduv1.x + dp1perp * nduv2.x;
    B = dp2perp * nduv1.y + dp1perp * nduv2.y;
    float maxLen = max(dot(T, T), dot(B, B));
    if (maxLen > 1e-6) {
      float invMax = inversesqrt(maxLen);
      T *= invMax;
      B *= invMax;
      hasCotangent = true;
    }
  }

  // Biome-Masked Steep POM: stone flagstones carve deep 3D relief while grass stays soft
  float pomMask = clamp(dot(rawW, u_layerPomWeights) * (1.0 - cliffFactor), 0.0, 1.0);
  float puddleFill = mix(1.0, 0.22, smoothstep(0.35, 0.85, wetMask));
  float effPomScale = u_terrainPomScale * pomMask * puddleFill;

  TerrainPomResult pom;
  pom.shift = vec2(0.0);
  pom.selfShadow = 1.0;
  pom.cavityAo = 1.0;
  pom.hitHeight = 1.0;
  pom.effectWeight = 0.0;
  if (effPomScale > 0.0004 && hasCotangent) {
    pom = evaluateTerrainPom(rawW, v_uv, baseDdx, baseDdy, T, B, geomN, V, sunL, pomMask, effPomScale, biomeMix);
  }
  vec2 pomShift = pom.shift;
  float pomSelfShadow = pom.selfShadow;
  float pomCavityAo = pom.cavityAo;
  float pomHitHeight = pom.hitHeight;

  vec2 aspect = max(u_layerTileAspect, vec2(0.05));
  BiomeEvalResult bs;
  if (biomeMix <= 0.004) {
    bs = evaluateBiomePlanar(0, rawW, v_uv, pomShift, baseDdx, baseDdy, aspect);
  } else if (biomeMix >= 0.996) {
    bs = evaluateBiomePlanar(4, rawW, v_uv, pomShift, baseDdx, baseDdy, aspect);
  } else {
    BiomeEvalResult ba = evaluateBiomePlanar(0, rawW, v_uv, pomShift, baseDdx, baseDdy, aspect);
    BiomeEvalResult bb = evaluateBiomePlanar(4, rawW, v_uv, pomShift, baseDdx, baseDdy, aspect);
    float span = max(u_heightBlendContrast, 0.04);
    float bf = smoothstep(0.5 - span, 0.5 + span, biomeMix + (bb.peakH - ba.peakH) * 0.28);
    bs.albedo = mix(ba.albedo, bb.albedo, bf);
    bs.roughness = mix(ba.roughness, bb.roughness, bf);
    bs.tn = mix(ba.tn, bb.tn, bf);
    bs.peakH = mix(ba.peakH, bb.peakH, bf);
  }
  vec3 planarAlbedo = bs.albedo;
  float planarRough = bs.roughness;
  float tnZ = sqrt(max(1.0 - dot(bs.tn, bs.tn), 0.05));
  vec3 N = hasCotangent ? normalize(T * bs.tn.x + B * bs.tn.y + geomN * tnZ) : geomN;

  vec3 albedo = planarAlbedo;
  float roughness = planarRough;

  // World-space Triplanar cliff rock projection eliminates UV stretching on vertical cliffs
  if (cliffFactor > 0.002) {
    vec3 cliffAlbedo; float cliffRough; vec3 cliffN; float cliffH;
    if (biomeMix <= 0.004) {
      evaluateBiomeCliff(u_triplanarCliffLayer, v_worldPos, geomN, cliffAlbedo, cliffRough, cliffN, cliffH);
    } else if (biomeMix >= 0.996) {
      evaluateBiomeCliff(u_triplanarCliffLayer + 4, v_worldPos, geomN, cliffAlbedo, cliffRough, cliffN, cliffH);
    } else {
      vec3 cAlbA; float cRA; vec3 cNA; float cHA;
      vec3 cAlbB; float cRB; vec3 cNB; float cHB;
      evaluateBiomeCliff(u_triplanarCliffLayer, v_worldPos, geomN, cAlbA, cRA, cNA, cHA);
      evaluateBiomeCliff(u_triplanarCliffLayer + 4, v_worldPos, geomN, cAlbB, cRB, cNB, cHB);
      float bf = smoothstep(0.34, 0.66, biomeMix + (cHB - cHA) * 0.28);
      cliffAlbedo = mix(cAlbA, cAlbB, bf);
      cliffRough = mix(cRA, cRB, bf);
      cliffN = normalize(mix(cNA, cNB, bf));
      cliffH = mix(cHA, cHB, bf);
    }
    float cliffBlend = clamp(smoothstep(0.08, 0.88, cliffFactor + (cliffH - 0.5) * 0.28 * cliffFactor), 0.0, 1.0);
    albedo = mix(albedo, cliffAlbedo, cliffBlend);
    roughness = mix(roughness, cliffRough, cliffBlend);
    N = normalize(mix(N, cliffN, cliffBlend));
  }

  // Optional Macro Biome Tint map (centered at 128/255 = 1.0 neutral; Radiant warm / Dire cool / damp shore)
  if (u_hasBaseColorMap == 1 && u_biomeTintStrength > 0.001) {
    vec3 tintMul = clamp(baseTintSample.rgb * 2.0, vec3(0.25), vec3(1.75));
    albedo *= mix(vec3(1.0), tintMul, u_biomeTintStrength);
  }

  // Large-scale painterly Macro Variation breaks tile repetition across wide MOBA sightlines
  if (u_macroVariationStrength > 0.001) {
    vec2 mp = v_worldPos.xz * u_macroScale;
    float mA = latticeNoise(mp);
    float mB = latticeNoise(mp * 2.4 + vec2(7.3, -5.1));
    float macroVal = (mA * 0.65 + mB * 0.35) * 2.0 - 1.0;
    vec3 warmCool = mix(vec3(0.94, 0.99, 1.05), vec3(1.06, 1.01, 0.92), mB);
    albedo *= (1.0 + macroVal * u_macroVariationStrength) * mix(vec3(1.0), warmCool, u_macroVariationStrength * 1.15);
  }

  if (pom.effectWeight > 0.001) {
    albedo *= mix(1.0, mix(0.88, 1.05, pomHitHeight), pom.effectWeight);
    roughness = mix(
      roughness,
      mix(min(roughness + 0.08, 1.0), max(roughness - 0.06, 0.16), pomHitHeight),
      pom.effectWeight
    );
  }
  albedo *= u_baseColor.rgb;

  if (u_debugViewMode == 1) {
    outColor = vec4(N * 0.5 + 0.5, 1.0);
    outSurface = vec4(0.5, 0.5, 1.0, 0.0);
    return;
  }
  if (u_debugViewMode == 2) {
    float linD = clamp(length(u_cameraPos - v_worldPos) / max(u_cameraFar, 1.0), 0.0, 1.0);
    float vis = 1.0 - clamp(log(1.0 + linD * 24.0) / log(25.0), 0.0, 1.0);
    outColor = vec4(vec3(vis), 1.0);
    outSurface = vec4(0.5, 0.5, 1.0, 0.0);
    return;
  }

  float metallic = clamp(u_metallic, 0.0, 1.0);
  roughness = clamp(roughness * (0.45 + u_roughness * 0.65), 0.06, 1.0);

  float shoreWet = 0.0;
  float shoreSheen = 0.0;
  if (u_shoreWetParams.y > 0.001 && u_shoreWetParams.z > 0.001) {
    float sn = (latticeNoise(v_worldPos.xz * 0.65) - 0.5) * 0.24;
    float band = 1.0 - smoothstep(u_shoreWetParams.x - 0.14, u_shoreWetParams.x + u_shoreWetParams.y, v_worldPos.y + sn * u_shoreWetParams.y);
    shoreWet = clamp(band * u_shoreWetParams.z, 0.0, 1.0);
    shoreSheen = shoreWet * smoothstep(u_shoreWetParams.x - 0.18, u_shoreWetParams.x + 0.04, v_worldPos.y);
  }
  float effWet = max(wetMask, shoreWet);
  float specWet = max(wetMask, shoreSheen);
  if (effWet > 0.001) {
    albedo *= mix(1.0, 0.54, effWet * (1.0 - metallic));
    roughness = mix(roughness, max(roughness * 0.78, 0.52), shoreWet * (1.0 - shoreSheen));
    roughness = mix(roughness, 0.14, shoreSheen);
    roughness = mix(roughness, 0.045, smoothstep(0.18, 0.88, wetMask));
    float puddleFlat = smoothstep(0.5, 0.9, wetMask);
    N = normalize(mix(N, vec3(0.0, 1.0, 0.0), puddleFlat * 0.85));
  }

  float ao = pomCavityAo;
  vec3 F0 = mix(vec3(mix(0.04, 0.075, specWet)), albedo, metallic);
  float geomNdotL = max(dot(geomN, sunL), 0.0);
  float shadow = 1.0;
  if (u_shadowEnabled == 1) {
    if (u_csmCascadeCount > 1) {
      float viewZ = -dot(vec4(v_worldPos, 1.0), u_viewRow2);
      shadow = sampleCsmShadow(
        u_shadowMap, v_worldPos, geomN, u_shadowNormalBias, viewZ, u_csmMatrices, u_csmSplits,
        u_csmCascadeCount, u_csmBlendFraction, u_shadowBias, geomNdotL, u_shadowPcf
      );
    } else {
      shadow = sampleDirectionalShadow(u_shadowMap, v_shadowCoord, u_shadowBias, geomNdotL, u_shadowPcf);
    }
  }
  shadow *= evaluateWorldCloudShadow(v_worldPos, sunL) * pomSelfShadow;

  vec3 sunRadiance = u_sunColor * (u_sunIntensity * shadow);
  float directRough = filterDirectRoughness(roughness, alphaFloor);
  vec3 Lo = evaluateDirectPbr(N, V, sunL, sunRadiance, albedo, metallic, directRough, F0);
  Lo += evaluateDynamicLights(v_worldPos, N, V, albedo, metallic, directRough, F0, false);

  vec3 ambient = vec3(0.0);
  if (u_giEnabled == 1) {
    float giSkyVis = 1.0;
    vec3 giIrr = sampleLightProbeGi(v_worldPos, N, giSkyVis);
    float specOccl = mix(1.0, giSkyVis, u_giSpecOcclusion);
    vec3 specOnly = evaluateAnalyticIbl(
      N, V, sunL, u_sunColor, u_ambientSky, u_ambientGround,
      0.0, u_iblIntensity * specOccl, albedo, metallic, roughness, F0, ao
    );
    float NdotV = max(dot(N, V), 0.001);
    float fDielGi = fresnelSchlickRoughness(NdotV, vec3(0.04), roughness).r;
    float kDgi = (1.0 - fDielGi) * (1.0 - metallic);
    ambient = kDgi * albedo * giIrr * ao + specOnly;
  } else {
    ambient = evaluateAnalyticIbl(
      N, V, sunL, u_sunColor, u_ambientSky, u_ambientGround,
      u_ambientIntensity, u_iblIntensity, albedo, metallic, roughness, F0, ao
    );
  }

  vec3 color = applyWorldOverlay(ambient + Lo + u_emissive, v_worldPos);
  if (u_applyOutputEncoding == 1) {
    color = applyToneMappingAndGamma(color, u_toneMappingMode, u_exposure, u_gamma);
  }
  // Bound the final attachment value, never the GGX density.
  outColor = vec4(min(color, vec3(65504.0)), u_baseColor.a);

  float baseRefl = mix(0.05, 0.92, metallic);
  float wetRefl = max(baseRefl, specWet * 0.44);
  float ssrMask = u_ssrIntensity <= 0.001 ? 0.0 : clamp(wetRefl * min(u_ssrIntensity, 1.5), 0.0, 1.0);
  outSurface = vec4(encodeOctNormal(N), roughness, ssrMask);
}
`;
