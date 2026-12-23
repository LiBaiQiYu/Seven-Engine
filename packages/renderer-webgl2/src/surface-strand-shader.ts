import type { MaterialShaderExtension } from '@ure/renderer-core';
import { OCT_NORMAL_CHUNK, OUTPUT_ENCODING_CHUNK, SHADOW_SAMPLING_CHUNK } from './shader-chunks';

export const GLSL_STRAND_EXT_VS_HEADER_MARKER = '/*__URE_STRAND_EXT_VS_HEADER__*/';
export const GLSL_STRAND_EXT_VS_HOOK_MARKER = '/*__URE_STRAND_EXT_VS_HOOK__*/';

/**
 * GLSL ES 3.00 GPU-instanced view-aligned surface strand / micro-card vertex shader (`ADR-0133`).
 * Generates a tapered 3-vertex triangle directly from `gl_VertexID` (zero template VBO),
 * applies optional `MaterialShaderExtension` vertex hooks (e.g. branch sway, `ADR-0112`),
 * expands width perpendicular to `cross(toCam, strandAxis)` with `minPixelWidth` clamping,
 * and attenuates sub-pixel strands smoothly for anti-aliased silhouettes.
 */
export const SURFACE_STRAND_VERTEX_SHADER = `#version 300 es
precision highp float;

layout(location = 0) in vec4 a_strandPosLen;   // xyz = base pos, w = length
layout(location = 1) in vec4 a_strandDirWidth; // xyz = growth dir, w = halfWidth
layout(location = 2) in vec4 a_strandColor;    // rgb = linear root color, w = tipBoost

uniform mat4 u_viewProjection;
uniform mat4 u_lightViewProjection;
uniform vec3 u_cameraPos;
uniform float u_shadowNormalBias;
uniform vec4 u_strandParams; // x = pixelScale, y = minPixelWidth, z = rootOcclusion, w = tipBrightness
uniform vec4 u_lodMeta;      // x = activeCount, y = totalCount, z = roughness, w = receiveShadow
uniform vec4 u_ext[8];

out vec3 v_worldPos;
out vec3 v_worldNormal;
out vec3 v_tangent;
out vec3 v_color;
out vec4 v_shadowCoord;
out float v_strandT;
out float v_tipBoost;
out float v_coverage;

${GLSL_STRAND_EXT_VS_HEADER_MARKER}

void main() {
  int vid = gl_VertexID;
  float isTip = vid == 2 ? 1.0 : 0.0;
  float sideSign = vid == 0 ? -1.0 : (vid == 1 ? 1.0 : 0.0);

  vec3 basePos = a_strandPosLen.xyz;
  float len = max(a_strandPosLen.w, 1e-5);
  vec3 rawDir = a_strandDirWidth.xyz;
  float dirLen = length(rawDir);
  vec3 dir = dirLen > 1e-5 ? rawDir / dirLen : vec3(0.0, 1.0, 0.0);
  float halfW = max(a_strandDirWidth.w, 1e-5);

  float activeN = max(u_lodMeta.x, 1.0);
  float totalN = max(u_lodMeta.y, 1.0);
  float lodFade = 1.0;
  if (activeN + 0.5 < totalN) {
    float idx = float(gl_InstanceID);
    float fadeStart = activeN * 0.85;
    lodFade = 1.0 - smoothstep(fadeStart, activeN, idx);
    len *= mix(0.25, 1.0, lodFade);
  }

  // Transform root and tip through optional vertex extension (compatible with ADR-0112 hooks).
  vec3 rootLocalPos = basePos;
  vec3 rootWorldPos = basePos;
  vec3 rootLocalNormal = dir;
  vec3 tipLocalPos = basePos + dir * len;
  vec3 tipWorldPos = tipLocalPos;
  vec3 tipLocalNormal = dir;
  vec2 extUv = vec2(0.5, 0.0);

  {
    vec3 extLocalPos = rootLocalPos;
    vec3 extLocalNormal = rootLocalNormal;
    vec3 extWorldPos = rootWorldPos;
    ${GLSL_STRAND_EXT_VS_HOOK_MARKER}
    rootWorldPos = extWorldPos;
    rootLocalNormal = extLocalNormal;
  }
  {
    vec3 extLocalPos = tipLocalPos;
    vec3 extLocalNormal = tipLocalNormal;
    vec3 extWorldPos = tipWorldPos;
    extUv = vec2(0.5, 1.0);
    ${GLSL_STRAND_EXT_VS_HOOK_MARKER}
    tipWorldPos = extWorldPos;
    tipLocalNormal = extLocalNormal;
  }

  vec3 axisVec = tipWorldPos - rootWorldPos;
  float axisLen = length(axisVec);
  vec3 axis = axisLen > 1e-5 ? axisVec / axisLen : normalize(rootLocalNormal);
  vec3 centerWorld = mix(rootWorldPos, tipWorldPos, isTip);
  vec3 toCamRaw = u_cameraPos - centerWorld;
  float dist = max(length(toCamRaw), 1e-4);
  vec3 toCam = toCamRaw / dist;

  vec3 sideVec = cross(toCam, axis);
  float sideLen = length(sideVec);
  if (sideLen < 1e-4) {
    vec3 fallback = abs(axis.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    sideVec = cross(fallback, axis);
    sideLen = max(length(sideVec), 1e-4);
  }
  sideVec /= sideLen;

  vec4 clipCenter = u_viewProjection * vec4(centerWorld, 1.0);
  float worldPerPixel = max(clipCenter.w, 0.001) * max(u_strandParams.x, 1e-6);
  float minHalfW = worldPerPixel * max(u_strandParams.y, 0.0) * 0.5;
  float finalHalfW = max(halfW, minHalfW);
  float widthCoverage = clamp(halfW / max(finalHalfW, 1e-6), 0.25, 1.0);

  vec3 worldPos = centerWorld + sideVec * (sideSign * finalHalfW * (1.0 - isTip));
  vec3 outNormal = normalize(mix(rootLocalNormal, toCam, 0.35));

  v_worldPos = worldPos;
  v_worldNormal = outNormal;
  v_tangent = axis;
  v_color = a_strandColor.rgb;
  v_tipBoost = a_strandColor.w;
  v_strandT = isTip;
  v_coverage = clamp(widthCoverage * lodFade, 0.0, 1.0);
  v_shadowCoord = u_lightViewProjection * vec4(worldPos + outNormal * u_shadowNormalBias, 1.0);
  gl_Position = u_viewProjection * vec4(worldPos, 1.0);
}
`;

export const SURFACE_STRAND_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec3 v_worldPos;
in vec3 v_worldNormal;
in vec3 v_tangent;
in vec3 v_color;
in vec4 v_shadowCoord;
in float v_strandT;
in float v_tipBoost;
in float v_coverage;

uniform vec3 u_cameraPos;
uniform vec3 u_ambientSky;
uniform vec3 u_ambientGround;
uniform float u_ambientIntensity;
uniform vec3 u_sunDir;
uniform vec3 u_sunColor;
uniform float u_sunIntensity;
uniform vec4 u_strandParams; // x = pixelScale, y = minPixelWidth, z = rootOcclusion, w = tipBrightness
uniform vec4 u_backlit;      // rgb = linear tint, w = strength
uniform vec4 u_lodMeta;      // x = activeCount, y = totalCount, z = roughness, w = receiveShadow
uniform int u_extraDirCount;
uniform vec3 u_extraDirDirs[4];
uniform vec3 u_extraDirColors[4];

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

layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outSurface;

${OCT_NORMAL_CHUNK}
${SHADOW_SAMPLING_CHUNK}
${OUTPUT_ENCODING_CHUNK}

vec3 evalStrandLight(
  vec3 albedo,
  vec3 N,
  vec3 T,
  vec3 V,
  vec3 L,
  vec3 radiance,
  float t,
  float roughness,
  float shadow
) {
  float wrap = clamp((dot(N, L) + 0.52) / 1.52, 0.0, 1.0);
  // Kajiya-Kay cylindrical highlight along strand tangent.
  vec3 H = normalize(L + V);
  float tDotH = dot(T, H);
  float sinTH = sqrt(max(0.0, 1.0 - tDotH * tDotH));
  float specExp = mix(10.0, 44.0, clamp(1.0 - roughness, 0.0, 1.0));
  float sheen = pow(sinTH, specExp) * (0.16 * (0.3 + 0.7 * t));
  // Forward-scattering backlit fuzz translucency strongest toward strand tips.
  float backDot = clamp(dot(V, -normalize(L + T * 0.25)), 0.0, 1.0);
  float backlit = pow(backDot, 3.0) * u_backlit.w * (0.25 + 0.75 * t);
  vec3 diffTerm = albedo * wrap;
  vec3 transTerm = u_backlit.rgb * (albedo * 0.85 + vec3(0.04)) * backlit;
  return (diffTerm + vec3(sheen) + transTerm) * radiance * shadow;
}

void main() {
  float t = clamp(v_strandT, 0.0, 1.0);
  vec3 N = normalize(v_worldNormal);
  vec3 T = normalize(v_tangent);
  vec3 V = normalize(u_cameraPos - v_worldPos);
  vec3 sunL = normalize(u_sunDir);

  float rootAo = mix(clamp(u_strandParams.z, 0.0, 1.0), 1.0, smoothstep(0.0, 0.65, t));
  float tipGain = mix(1.0, max(v_tipBoost * u_strandParams.w, 0.5), smoothstep(0.1, 1.0, t));
  vec3 albedo = max(v_color * tipGain, vec3(0.0));
  float rough = clamp(u_lodMeta.z, 0.1, 1.0);

  float shadow = 1.0;
  if (u_shadowEnabled == 1 && u_lodMeta.w > 0.5) {
    float ndotl = max(dot(N, sunL), 0.25);
    if (u_csmCascadeCount > 1) {
      float viewZ = -dot(vec4(v_worldPos, 1.0), u_viewRow2);
      shadow = sampleCsmShadow(
        u_shadowMap,
        v_worldPos,
        N,
        u_shadowNormalBias,
        viewZ,
        u_csmMatrices,
        u_csmSplits,
        u_csmCascadeCount,
        u_csmBlendFraction,
        u_shadowBias,
        ndotl,
        u_shadowPcf
      );
    } else {
      shadow = sampleDirectionalShadow(u_shadowMap, v_shadowCoord, u_shadowBias, ndotl, u_shadowPcf);
    }
  }

  float hemi = N.y * 0.5 + 0.5;
  vec3 color = mix(u_ambientGround, u_ambientSky, hemi) * (u_ambientIntensity * rootAo) * albedo;
  color += evalStrandLight(albedo, N, T, V, sunL, u_sunColor * u_sunIntensity, t, rough, shadow);
  for (int i = 0; i < 4; i++) {
    if (i >= u_extraDirCount) break;
    color += evalStrandLight(albedo, N, T, V, normalize(u_extraDirDirs[i]), u_extraDirColors[i], t, rough, 1.0);
  }
  color *= mix(0.65, 1.0, v_coverage);

  if (u_applyOutputEncoding == 1) {
    color = applyToneMappingAndGamma(color, u_toneMappingMode, u_exposure, u_gamma);
  }
  outColor = vec4(color, 1.0);
  outSurface = vec4(encodeOctNormal(N), rough, 0.02);
}
`;

/** Patch `SURFACE_STRAND_VERTEX_SHADER` with an optional `MaterialShaderExtension` GLSL vertex hook. */
export function patchGlslStrandVertexShader(
  baseSource: string,
  ext: MaterialShaderExtension | null | undefined,
): string {
  const g = ext?.glsl;
  const header = g?.vertexHeader ?? '';
  const transform = g?.vertexTransform ?? '';
  return baseSource
    .replace(GLSL_STRAND_EXT_VS_HEADER_MARKER, header)
    .replaceAll(GLSL_STRAND_EXT_VS_HOOK_MARKER, transform);
}
