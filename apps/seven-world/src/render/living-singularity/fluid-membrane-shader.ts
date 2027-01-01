import { createShaderExtension, type MaterialShaderExtension } from '@ure/renderer-core';

/**
 * Dual-backend translucent fluid membrane & tendril-web shader extension (ADR-0149, V3).
 * Uses motion-driven curl advection (`u_ext[1].zw`, `u_ext[2]`) plus `fluidFieldTex`
 * Voronoi tearing & electric sapphire tension rims.
 *
 * Uniform layout (`u_ext[0..2]`):
 * - `u_ext[0]`: `(simTime, castEnergy, channelEnergy, stealthFactor)`
 * - `u_ext[1]`: `(stasisFactor, hitFlash, flowEnergy, flowSwirl)`
 * - `u_ext[2]`: `(flowAdvX, flowAdvY, turnBank, stretchAmount)`
 */

const GLSL_FRAGMENT_SURFACE = `
float lmT = u_ext[0].x;
float lmCast = u_ext[0].y;
float lmChan = u_ext[0].z;
float lmStealth = u_ext[0].w;
float lmStasis = u_ext[1].x;
float lmHit = u_ext[1].y;
float lmFlowE = u_ext[1].z;
float lmFlowSwirl = u_ext[1].w;
vec2 lmAdv = u_ext[2].xy;
float lmUvBank = u_ext[2].z;
float lmStretch = u_ext[2].w;
vec2 lmUv = extUv;
float lmEdgeU = smoothstep(0.02, 0.28, lmUv.x) * (1.0 - smoothstep(0.72, 0.98, lmUv.x));
float lmEdgeV = smoothstep(0.0, 0.16, lmUv.y) * (1.0 - smoothstep(0.52, 1.0, lmUv.y));
vec2 lmCurl = vec2(
  cos(lmUv.y * 5.2 + lmT * 0.9 + lmFlowSwirl * 0.35),
  -cos(lmUv.x * 4.8 - lmT * 0.75 + lmUvBank * 1.4)
) * (0.015 + 0.028 * clamp(lmFlowE, 0.0, 2.0));
vec2 lmUvA = vec2(
  lmUv.x * 1.15 + lmAdv.x * 0.45 + lmCurl.x + lmT * 0.04,
  lmUv.y * (1.25 - lmStretch * 0.28) + lmAdv.y * 0.65 - lmT * 0.14 + lmCurl.y
);
vec2 lmUvB = vec2(
  lmUv.x * 1.9 - lmAdv.x * 0.3 - lmCurl.y,
  lmUv.y * 1.8 + lmAdv.y * 0.95 - lmT * 0.22 + 0.31 + lmCurl.x
);
vec4 lmTA = textureLod(u_baseColorMap, lmUvA, 0.0);
vec4 lmTB = textureLod(u_baseColorMap, lmUvB, 0.0);
float lmStreak = lmTA.r * 0.65 + lmTB.r * 0.35;
float lmWeb = lmTA.g * 0.65 + lmTB.g * 0.35;
float lmEdge = lmWeb - (0.36 + 0.05 * sin(lmT * 1.1) + lmChan * 0.1 + clamp(lmFlowE * 0.04, 0.0, 0.08));
float lmHole = smoothstep(-0.02, 0.08, lmEdge);
float lmAlpha = lmHole * (lmEdgeU * lmEdgeU) * lmEdgeV * (0.76 + 0.18 * lmChan);
float lmRim = pow(max(1.0 - abs(dot(normalize(extNormal), normalize(extViewDir))), 0.0), 3.0);
float lmThread = (1.0 - smoothstep(0.0, 0.11, abs(lmEdge))) * lmHole;
float lmBoost = 0.85 + clamp(lmFlowE * 0.3, 0.0, 0.78);
vec3 lmDeep = vec3(0.004, 0.002, 0.012);
vec3 lmNeb = vec3(0.24, 0.08, 0.62) * (pow(max(lmTA.b, 0.0), 1.8) * (0.25 + 0.75 * lmStreak) * lmBoost);
vec3 lmEdgeGlow = vec3(0.2, 0.56, 1.32) * (lmRim * 0.85 + lmThread * 0.82 * lmBoost + smoothstep(0.68, 0.96, lmStreak) * 0.22) * (0.9 + lmCast * 0.4 + lmChan * 0.85);
vec3 lmCol = lmNeb + lmEdgeGlow + vec3(0.65, 0.78, 1.3) * pow(max(lmTA.a, 0.0), 1.9) * 0.7;
lmCol = mix(lmCol, vec3(0.92, 0.7, 0.26) * (0.4 + lmRim), lmStasis * 0.7);
lmCol = mix(lmCol, lmCol * 1.45 + vec3(0.32, 0.22, 0.72), lmHit * 0.55);
extAlbedo = lmDeep;
extEmissive = lmCol;
extRoughness = 0.06;
extTransmission = clamp(0.42 - lmThread * 0.2 - lmRim * 0.14, 0.12, 0.48);
extThickness = 0.3 + lmWeb * 0.25;
extAlpha = clamp(lmAlpha * (1.0 - lmStealth * 0.55), 0.0, 0.94);
`;

const WGSL_FRAGMENT_SURFACE = `
let lmT = u_ext[0].x;
let lmCast = u_ext[0].y;
let lmChan = u_ext[0].z;
let lmStealth = u_ext[0].w;
let lmStasis = u_ext[1].x;
let lmHit = u_ext[1].y;
let lmFlowE = u_ext[1].z;
let lmFlowSwirl = u_ext[1].w;
let lmAdv = u_ext[2].xy;
let lmUvBank = u_ext[2].z;
let lmStretch = u_ext[2].w;
let lmUv = extUv;
let lmEdgeU = smoothstep(0.02, 0.28, lmUv.x) * (1.0 - smoothstep(0.72, 0.98, lmUv.x));
let lmEdgeV = smoothstep(0.0, 0.16, lmUv.y) * (1.0 - smoothstep(0.52, 1.0, lmUv.y));
let lmCurl = vec2f(
  cos(lmUv.y * 5.2 + lmT * 0.9 + lmFlowSwirl * 0.35),
  -cos(lmUv.x * 4.8 - lmT * 0.75 + lmUvBank * 1.4)
) * (0.015 + 0.028 * clamp(lmFlowE, 0.0, 2.0));
let lmUvA = vec2f(
  lmUv.x * 1.15 + lmAdv.x * 0.45 + lmCurl.x + lmT * 0.04,
  lmUv.y * (1.25 - lmStretch * 0.28) + lmAdv.y * 0.65 - lmT * 0.14 + lmCurl.y
);
let lmUvB = vec2f(
  lmUv.x * 1.9 - lmAdv.x * 0.3 - lmCurl.y,
  lmUv.y * 1.8 + lmAdv.y * 0.95 - lmT * 0.22 + 0.31 + lmCurl.x
);
let lmTA = textureSampleLevel(baseMap, baseSampler, lmUvA, 0.0);
let lmTB = textureSampleLevel(baseMap, baseSampler, lmUvB, 0.0);
let lmStreak = lmTA.r * 0.65 + lmTB.r * 0.35;
let lmWeb = lmTA.g * 0.65 + lmTB.g * 0.35;
let lmEdge = lmWeb - (0.36 + 0.05 * sin(lmT * 1.1) + lmChan * 0.1 + clamp(lmFlowE * 0.04, 0.0, 0.08));
let lmHole = smoothstep(-0.02, 0.08, lmEdge);
let lmAlpha = lmHole * (lmEdgeU * lmEdgeU) * lmEdgeV * (0.76 + 0.18 * lmChan);
let lmRim = pow(max(1.0 - abs(dot(normalize(extNormal), normalize(extViewDir))), 0.0), 3.0);
let lmThread = (1.0 - smoothstep(0.0, 0.11, abs(lmEdge))) * lmHole;
let lmBoost = 0.85 + clamp(lmFlowE * 0.3, 0.0, 0.78);
let lmDeep = vec3f(0.004, 0.002, 0.012);
let lmNeb = vec3f(0.24, 0.08, 0.62) * (pow(max(lmTA.b, 0.0), 1.8) * (0.25 + 0.75 * lmStreak) * lmBoost);
let lmEdgeGlow = vec3f(0.2, 0.56, 1.32) * (lmRim * 0.85 + lmThread * 0.82 * lmBoost + smoothstep(0.68, 0.96, lmStreak) * 0.22) * (0.9 + lmCast * 0.4 + lmChan * 0.85);
var lmCol = lmNeb + lmEdgeGlow + vec3f(0.65, 0.78, 1.3) * pow(max(lmTA.a, 0.0), 1.9) * 0.7;
lmCol = mix(lmCol, vec3f(0.92, 0.7, 0.26) * (0.4 + lmRim), lmStasis * 0.7);
lmCol = mix(lmCol, lmCol * 1.45 + vec3f(0.32, 0.22, 0.72), lmHit * 0.55);
extAlbedo = lmDeep;
extEmissive = lmCol;
extRoughness = 0.06;
extTransmission = clamp(0.42 - lmThread * 0.2 - lmRim * 0.14, 0.12, 0.48);
extThickness = 0.3 + lmWeb * 0.25;
extAlpha = clamp(lmAlpha * (1.0 - lmStealth * 0.55), 0.0, 0.94);
`;

export function createFluidMembraneShaderExtension(): MaterialShaderExtension {
  return createShaderExtension({
    id: 'sw.ls.v3.fluid-membrane',
    affectsShadow: false,
    glsl: { fragmentSurface: GLSL_FRAGMENT_SURFACE },
    wgsl: { fragmentSurface: WGSL_FRAGMENT_SURFACE },
  });
}
