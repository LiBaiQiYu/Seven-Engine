import {
  NORMAL_PERTURB_CHUNK,
  OCT_NORMAL_CHUNK,
  OUTPUT_ENCODING_CHUNK,
  PBR_BRDF_CHUNK,
  SHADOW_SAMPLING_CHUNK,
  WET_PUDDLE_CHUNK,
  WORLD_OVERLAY_CHUNK,
} from './shader-chunks';

/**
 * GLSL ES 3.00 Cook-Torrance Metallic-Roughness PBR Fragment Shader with:
 * - Normal mapping, directional PCF shadows, 4 point lights, analytic IBL, world overlay
 * - Wetness & procedural rain-puddle darkening/smoothing (ADR-0018)
 * - Dual-target MRT output (`location = 0` HDR color, `location = 1` octahedral normal + roughness + SSR mask)
 */
export const PBR_FRAGMENT_SHADER = `#version 300 es
precision highp float;

#define MAX_POINT_LIGHTS 4

in vec3 v_worldPos;
in vec3 v_worldNormal;
in vec2 v_uv;
in vec4 v_shadowCoord;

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
uniform sampler2D u_baseColorMap;
uniform int u_hasNormalMap;
uniform sampler2D u_normalMap;
uniform int u_hasMetallicRoughnessMap;
uniform sampler2D u_metallicRoughnessMap;
uniform int u_hasOcclusionMap;
uniform sampler2D u_occlusionMap;
uniform int u_hasEmissiveMap;
uniform sampler2D u_emissiveMap;

uniform vec3 u_cameraPos;
uniform vec3 u_ambientSky;
uniform vec3 u_ambientGround;
uniform float u_ambientIntensity;
uniform float u_iblIntensity;
uniform vec3 u_sunDir;
uniform vec3 u_sunColor;
uniform float u_sunIntensity;

uniform int u_pointLightCount;
uniform vec3 u_pointLightPos[MAX_POINT_LIGHTS];
uniform vec3 u_pointLightColor[MAX_POINT_LIGHTS];
uniform float u_pointLightIntensity[MAX_POINT_LIGHTS];
uniform float u_pointLightRange[MAX_POINT_LIGHTS];

uniform int u_shadowEnabled;
uniform float u_shadowBias;
uniform int u_shadowPcf;
uniform sampler2D u_shadowMap;

uniform int u_applyOutputEncoding;
uniform int u_toneMappingMode;
uniform float u_exposure;
uniform float u_gamma;
uniform int u_debugViewMode;
uniform float u_cameraFar;

layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outSurface;
${NORMAL_PERTURB_CHUNK}
${OCT_NORMAL_CHUNK}
${WET_PUDDLE_CHUNK}
${SHADOW_SAMPLING_CHUNK}
${PBR_BRDF_CHUNK}
${WORLD_OVERLAY_CHUNK}
${OUTPUT_ENCODING_CHUNK}
void main() {
  vec4 texColor = u_hasBaseColorMap == 1 ? texture(u_baseColorMap, v_uv) : vec4(1.0);
  vec3 texLinear = u_hasBaseColorMap == 1 ? pow(texColor.rgb, vec3(2.2)) : vec3(1.0);
  vec4 albedo = vec4(u_baseColor.rgb * texLinear, u_baseColor.a * texColor.a);
  if (u_alphaCutoff > 0.0 && albedo.a < u_alphaCutoff) {
    discard;
  }

  vec3 N = normalize(v_worldNormal);
  if (!gl_FrontFacing) N = -N;
  if (u_hasNormalMap == 1) {
    vec3 mapN = texture(u_normalMap, v_uv).xyz;
    N = perturbNormal(N, v_worldPos, v_uv, mapN, u_normalScale);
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
    vec4 mr = texture(u_metallicRoughnessMap, v_uv);
    roughness *= mr.g;
    metallic *= mr.b;
  }
  metallic = clamp(metallic, 0.0, 1.0);
  roughness = clamp(roughness, 0.04, 1.0);

  // Rain wetness & procedural puddle darkening + mirror-smooth level normal flattening
  float wetMask = evaluateWetPuddleMask(v_worldPos, N, u_wetness, u_wetPuddleScale);
  if (wetMask > 0.001) {
    float porousDark = mix(1.0, 0.54, wetMask * (1.0 - metallic));
    albedo.rgb *= porousDark;
    roughness = mix(roughness, 0.042, smoothstep(0.18, 0.88, wetMask));
    float puddleFlat = smoothstep(0.5, 0.9, wetMask);
    N = normalize(mix(N, vec3(0.0, 1.0, 0.0), puddleFlat * 0.85));
  }

  float ao = 1.0;
  if (u_hasOcclusionMap == 1) {
    ao = mix(1.0, texture(u_occlusionMap, v_uv).r, u_occlusionStrength);
  }

  vec3 V = normalize(u_cameraPos - v_worldPos);
  vec3 F0 = mix(vec3(mix(0.04, 0.075, wetMask)), albedo.rgb, metallic);

  vec3 sunL = normalize(u_sunDir);
  float sunNdotL = max(dot(N, sunL), 0.0);
  float shadow = u_shadowEnabled == 1
    ? sampleDirectionalShadow(u_shadowMap, v_shadowCoord, u_shadowBias, sunNdotL, u_shadowPcf)
    : 1.0;

  vec3 Lo = evaluateDirectPbr(
    N,
    V,
    sunL,
    u_sunColor * (u_sunIntensity * shadow),
    albedo.rgb,
    metallic,
    roughness,
    F0
  );

  for (int i = 0; i < MAX_POINT_LIGHTS; i++) {
    if (i >= u_pointLightCount) break;
    vec3 toLight = u_pointLightPos[i] - v_worldPos;
    float distSq = dot(toLight, toLight);
    float dist = sqrt(max(distSq, 0.0001));
    float range = max(u_pointLightRange[i], 0.001);
    if (dist < range) {
      float ratio = dist / range;
      float r2 = ratio * ratio;
      float window = clamp(1.0 - r2 * r2, 0.0, 1.0);
      float atten = (window * window) / (distSq + 1.0);
      vec3 radiance = u_pointLightColor[i] * (u_pointLightIntensity[i] * atten);
      Lo += evaluateDirectPbr(N, V, toLight / dist, radiance, albedo.rgb, metallic, roughness, F0);
    }
  }

  vec3 ambient = evaluateAnalyticIbl(
    N,
    V,
    sunL,
    u_sunColor,
    u_ambientSky,
    u_ambientGround,
    u_ambientIntensity,
    u_iblIntensity,
    albedo.rgb,
    metallic,
    roughness,
    F0,
    ao
  );

  vec3 emissiveTex = u_hasEmissiveMap == 1 ? pow(texture(u_emissiveMap, v_uv).rgb, vec3(2.2)) : vec3(1.0);
  vec3 emissiveTerm = u_emissive * emissiveTex;
  vec3 color = applyWorldOverlay(ambient + Lo + emissiveTerm, v_worldPos);

  if (u_applyOutputEncoding == 1) {
    color = applyToneMappingAndGamma(color, u_toneMappingMode, u_exposure, u_gamma);
  }
  outColor = vec4(color, albedo.a);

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
