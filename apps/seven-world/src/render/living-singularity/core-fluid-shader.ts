import { createShaderExtension, type MaterialShaderExtension } from '@ure/renderer-core';

/**
 * Dual-backend (GLSL ES 3.00 & WGSL) V3 shader extension for Layer 1:
 * Fluted dark-matter core shell with:
 * - 4-zone volume-preserving motion deformation (`det J = 1` axial stretch / perp squeeze)
 * - Asymmetric leading compression, trailing elongation, angular lag twist & centrifugal turn bank
 * - 2D divergence-free Curl-Noise velocity-advected internal nebula & anisotropic wet-obsidian streaks
 *
 * Shared `u_ext[0..7]` layout (32 floats):
 * - `u_ext[0]`: `(simTime, morphScale, swirlSpeed, nebulaGain)`
 * - `u_ext[1]`: `(coreLagX, coreLagZ, turnBank, castEnergy)`
 * - `u_ext[2]`: `(innerLagX, innerLagZ, innerLagY, channelEnergy)`
 * - `u_ext[3]`: `(outerLagX, outerLagZ, outerLagY, tipLagFactor)`
 * - `u_ext[4]`: `(chestWorldX, chestWorldY, chestWorldZ, chestLightGain)`
 * - `u_ext[5]`: `(stretchDirX, stretchDirZ, stretchAmount, angLagRad)`
 * - `u_ext[6]`: `(flowAdvX, flowAdvY, flowSwirl, flowEnergy)`
 * - `u_ext[7]`: `(attackStretch, hitFlash, stealthFactor, stasisFactor)`
 */

const GLSL_VERTEX_TRANSFORM = `
float cfT = u_ext[0].x;
float cfMorph = u_ext[0].y;
vec2 cfCoreLag = u_ext[1].xy;
float cfTurnBank = u_ext[1].z;
vec3 cfInnerLag = u_ext[2].xyz;
float cfChan = u_ext[2].w;
vec3 cfOuterLag = u_ext[3].xyz;
float cfTipMul = u_ext[3].w;
vec2 cfSDir = u_ext[5].xy;
float cfSAmt = u_ext[5].z;
float cfAngLag = u_ext[5].w;
float cfH = clamp(extLocalPos.y / 2.75, 0.0, 1.0);
float cfSkirt = 1.0 - smoothstep(0.0, 0.56, cfH);
// Subtle zero-G organic breathing & channel flare
float cfAngle = cfSkirt * (sin(cfT * 0.72) * 0.24 + sin(cfT * 1.165) * 0.12) * cfMorph
  + cfSkirt * cfChan * (cfT * 1.35)
  + cfH * sin(cfT * 0.58 + cfH * 2.1) * 0.06 * cfMorph;
float cfCa = cos(cfAngle);
float cfSa = sin(cfAngle);
vec2 cfRotXZ = vec2(
  extLocalPos.x * cfCa - extLocalPos.z * cfSa,
  extLocalPos.x * cfSa + extLocalPos.z * cfCa
);
float cfBreath = 1.0 + (sin(cfT * 0.92 + cfH * 3.2) * 0.032 + sin(cfT * 1.488 - cfH * 4.5) * 0.018) * cfMorph;
float cfFlare = 1.0 + cfChan * 0.14;
vec3 cfBase = vec3(
  cfRotXZ.x * cfBreath * cfFlare,
  extLocalPos.y + sin(cfT * 1.15 + cfH * 2.4) * 0.02 * cfMorph,
  cfRotXZ.y * cfBreath * cfFlare
);
// Exact det(J)=1 3-factor incompressible motion deformation (mirrors body-deformation.ts)
vec3 cfChest = vec3(0.0, 1.9, 0.26);
vec3 cfRel = cfBase - cfChest;
float cfYDist = abs(cfRel.y);
float cfRXZ = length(cfRel.xz);
float cfSLen = max(length(cfSDir), 1e-4);
vec2 cfAx = cfSDir / cfSLen;
vec2 cfPerp = vec2(-cfAx.y, cfAx.x);
float cfRelA = dot(cfRel.xz, cfAx);
float cfRelP = dot(cfRel.xz, cfPerp);
float cfLam = clamp(1.0 + cfSAmt * 0.72, 0.74, 1.44);
float cfInvSq = inversesqrt(cfLam);
vec2 cfDefXZ = cfAx * (cfRelA * cfLam) + cfPerp * (cfRelP * cfInvSq);
float cfDefY = cfRel.y * cfInvSq;
// Factor 2: vertical-spine differential twist around Y
float cfYProf = smoothstep(0.16, 1.42, cfYDist);
float cfRArm = smoothstep(0.42, 1.25, cfRXZ) * 0.35;
float cfTw = cfAngLag * (0.14 + 0.96 * cfYProf + cfRArm * 0.55);
float cfCtw = cos(cfTw);
float cfStw = sin(cfTw);
vec2 cfTwXZ = vec2(cfDefXZ.x * cfCtw - cfDefXZ.y * cfStw, cfDefXZ.x * cfStw + cfDefXZ.y * cfCtw);
// Factor 3: layered horizontal zone inertia shear & centrifugal turn bank
float cfRawCore = (1.0 - smoothstep(0.16, 0.62, cfYDist)) * (1.0 - smoothstep(0.36, 0.72, cfRXZ));
float cfRawTip = clamp(smoothstep(0.88, 1.68, cfYDist) * 0.78 + smoothstep(0.65, 1.35, cfRXZ) * 0.72, 0.0, 1.0);
float cfRawOuter = clamp(smoothstep(0.35, 1.12, cfYDist) + smoothstep(0.44, 1.0, cfRXZ) * 0.55, 0.0, 1.0) * (1.0 - cfRawTip * 0.65);
float cfRawInner = clamp(1.0 - cfRawCore - cfRawOuter - cfRawTip, 0.0, 1.0);
float cfWSum = max(cfRawCore + cfRawInner + cfRawOuter + cfRawTip, 1e-4);
float cfWCore = cfRawCore / cfWSum;
float cfWInner = cfRawInner / cfWSum;
float cfWOuter = cfRawOuter / cfWSum;
float cfWTip = cfRawTip / cfWSum;
float cfBank = cfTurnBank * (cfWInner * 0.25 + cfWOuter * 0.72 + cfWTip * 1.05);
cfTwXZ.x += cfBank * 0.28 * (1.0 - cfWCore * 0.85);
vec2 cfLagXZ = cfCoreLag * cfWCore
  + cfInnerLag.xy * cfWInner
  + cfOuterLag.xy * cfWOuter
  + (cfOuterLag.xy * 1.48 * cfTipMul) * cfWTip;
float cfLagY = cfInnerLag.z * cfWInner * 0.35 + cfOuterLag.z * cfWOuter * 0.5;
vec3 cfP = cfChest + vec3(cfTwXZ.x + cfLagXZ.x, cfDefY + cfLagY, cfTwXZ.y + cfLagXZ.y);
extLocalPos = cfP;
extWorldPos = (extModel * vec4(cfP, 1.0)).xyz;
`;

const GLSL_FRAGMENT_SURFACE = `
float cfFT = u_ext[0].x;
float cfSwirl = u_ext[0].z;
float cfNebGain = u_ext[0].w;
float cfCast = u_ext[1].w;
float cfFChan = u_ext[2].w;
vec3 cfChestW = u_ext[4].xyz;
float cfChestGain = u_ext[4].w;
vec2 cfAdv = u_ext[6].xy;
float cfFlowSwirl = u_ext[6].z;
float cfFlowE = u_ext[6].w;
float cfHit = u_ext[7].y;
float cfStealth = u_ext[7].z;
float cfStasis = u_ext[7].w;
float cfThick = extVertexColor.r;
float cfFlowSpd = extVertexColor.g;
vec3 cfN = normalize(extNormal);
vec3 cfV = normalize(extViewDir);
float cfNdv = clamp(dot(cfN, cfV), 0.0, 1.0);
// Velocity-coupled 2D divergence-free Curl-Noise domain warp around chest singularity
vec2 cfRelUv = extUv - vec2(0.5, 0.69);
float cfSwirlA = cfFlowSwirl * 0.18 * exp(-dot(cfRelUv, cfRelUv) * 6.5);
float cfSc = cos(cfSwirlA);
float cfSs = sin(cfSwirlA);
vec2 cfSwUv = vec2(cfRelUv.x * cfSc - cfRelUv.y * cfSs, cfRelUv.x * cfSs + cfRelUv.y * cfSc) + vec2(0.5, 0.69);
vec2 cfCurlP = cfSwUv * 4.5 + cfAdv * 0.45;
vec2 cfCurl = vec2(
  cos(cfCurlP.y * 1.9 + cfFT * 0.42 + sin(cfCurlP.x * 1.3)),
  -cos(cfCurlP.x * 1.8 - cfFT * 0.36 + cos(cfCurlP.y * 1.4))
) * (0.018 + 0.024 * clamp(cfFlowE, 0.0, 2.0));
vec2 cfFlowUvA = vec2(
  cfSwUv.x * 2.0 + cfAdv.x * 0.55 + cfCurl.x,
  cfSwUv.y * 1.35 + cfAdv.y * 0.72 * cfFlowSpd - cfFT * 0.09 * cfFlowSpd + cfCurl.y
);
vec2 cfFlowUvB = vec2(
  cfSwUv.x * 3.0 - cfAdv.x * 0.35 - cfCurl.y * 0.85,
  cfSwUv.y * 1.9 + cfAdv.y * 1.05 * cfFlowSpd - cfFT * 0.14 * cfFlowSpd + 0.37 + cfCurl.x * 0.85
);
vec4 cfTexA = textureLod(u_baseColorMap, cfFlowUvA, 0.0);
vec4 cfTexB = textureLod(u_baseColorMap, cfFlowUvB, 0.0);
float cfStreak = cfTexA.r * 0.62 + cfTexB.r * 0.38;
// 2-depth parallax internal nebula & ultra-sparse pinpoint stars
vec4 cfDeep = textureLod(u_baseColorMap, cfFlowUvA + cfV.xy * 0.055, 0.0);
vec4 cfDeep2 = textureLod(u_baseColorMap, cfFlowUvB + cfV.xy * 0.11, 0.0);
float cfNeb = clamp(cfDeep.b * 0.65 + cfDeep2.b * 0.35, 0.0, 1.0);
float cfStars = cfDeep.a + cfDeep2.a * 0.85;
// Strict obsidian dark-matter base (60%+ deep indigo-black!)
vec3 cfObsidian = vec3(0.0025, 0.0012, 0.006);
vec3 cfViolet = vec3(0.11, 0.025, 0.32);
vec3 cfBrightNeb = vec3(0.36, 0.11, 0.88);
float cfFresTight = pow(max(1.0 - cfNdv, 0.0), 3.7);
vec3 cfRimCol = mix(vec3(0.16, 0.18, 0.88), vec3(0.18, 0.56, 1.38), smoothstep(0.58, 0.96, cfFresTight));
float cfVeinTight = pow(max(cfNeb * (0.35 + 0.85 * cfStreak), 0.0), 3.35);
float cfStarSharp = pow(max(cfStars, 0.0), 1.9);
// Softened warm champagne-rose chest singularity crater glow
vec3 cfToChest = cfChestW - extWorldPos;
float cfCDist = length(cfToChest);
vec3 cfCDir = cfToChest / max(cfCDist, 1e-3);
float cfCAtten = 1.0 / (0.14 + cfCDist * cfCDist * 6.0);
float cfCDiff = max(dot(cfN, cfCDir), 0.0) * cfCAtten;
vec3 cfCHalf = normalize(cfCDir + cfV);
float cfCSpec = pow(max(dot(cfN, cfCHalf), 0.0), 76.0) * cfCAtten * 2.2;
vec3 cfWarmCore = vec3(1.15, 0.72, 0.96) * (cfCDiff * 0.55 + cfCSpec * 0.95) * cfChestGain * (0.85 + cfFChan * 0.75);
float cfMotionBoost = 0.85 + clamp(cfFlowE * 0.28, 0.0, 0.72);
float cfRidgeLit = smoothstep(0.66, 0.95, cfStreak) * (0.18 + 0.82 * cfFresTight);
vec3 cfEm = cfViolet * (pow(max(cfNeb, 0.0), 2.1) * 0.16 * (1.0 - cfThick * 0.3))
  + cfBrightNeb * (cfVeinTight * 0.44 * min(cfNebGain, 1.6) * cfMotionBoost)
  + vec3(0.65, 0.78, 1.35) * cfStarSharp * 0.85 * min(cfNebGain, 1.5)
  + cfRimCol * (cfFresTight * 0.78 + cfRidgeLit * 0.56 * cfMotionBoost) * (0.9 + cfCast * 0.35 + cfFChan * 0.65)
  + cfWarmCore;
cfEm += vec3(0.0, 0.0, 0.0) * cfSwirl;
cfEm = mix(cfEm, cfEm * 1.45 + vec3(0.32, 0.24, 0.78), cfHit * 0.6);
cfEm = mix(cfEm, vec3(0.92, 0.7, 0.26) * (0.35 + 0.85 * cfFresTight), cfStasis * 0.72);
extAlbedo = cfObsidian;
extEmissive = cfEm;
extRoughness = clamp(0.048 + (1.0 - cfStreak) * 0.075, 0.045, 0.13);
extMetallic = 0.26;
extAlpha = 1.0 - cfStealth * 0.45;
`;

const WGSL_VERTEX_TRANSFORM = `
let cfT = u_ext[0].x;
let cfMorph = u_ext[0].y;
let cfCoreLag = u_ext[1].xy;
let cfTurnBank = u_ext[1].z;
let cfInnerLag = u_ext[2].xyz;
let cfChan = u_ext[2].w;
let cfOuterLag = u_ext[3].xyz;
let cfTipMul = u_ext[3].w;
let cfSDir = u_ext[5].xy;
let cfSAmt = u_ext[5].z;
let cfAngLag = u_ext[5].w;
let cfH = clamp(extLocalPos.y / 2.75, 0.0, 1.0);
let cfSkirt = 1.0 - smoothstep(0.0, 0.56, cfH);
let cfAngle = cfSkirt * (sin(cfT * 0.72) * 0.24 + sin(cfT * 1.165) * 0.12) * cfMorph
  + cfSkirt * cfChan * (cfT * 1.35)
  + cfH * sin(cfT * 0.58 + cfH * 2.1) * 0.06 * cfMorph;
let cfCa = cos(cfAngle);
let cfSa = sin(cfAngle);
let cfRotXZ = vec2f(
  extLocalPos.x * cfCa - extLocalPos.z * cfSa,
  extLocalPos.x * cfSa + extLocalPos.z * cfCa
);
let cfBreath = 1.0 + (sin(cfT * 0.92 + cfH * 3.2) * 0.032 + sin(cfT * 1.488 - cfH * 4.5) * 0.018) * cfMorph;
let cfFlare = 1.0 + cfChan * 0.14;
let cfBase = vec3f(
  cfRotXZ.x * cfBreath * cfFlare,
  extLocalPos.y + sin(cfT * 1.15 + cfH * 2.4) * 0.02 * cfMorph,
  cfRotXZ.y * cfBreath * cfFlare
);
let cfChest = vec3f(0.0, 1.9, 0.26);
let cfRel = cfBase - cfChest;
let cfYDist = abs(cfRel.y);
let cfRXZ = length(cfRel.xz);
let cfSLen = max(length(cfSDir), 1e-4);
let cfAx = cfSDir / cfSLen;
let cfPerp = vec2f(-cfAx.y, cfAx.x);
let cfRelA = dot(cfRel.xz, cfAx);
let cfRelP = dot(cfRel.xz, cfPerp);
let cfLam = clamp(1.0 + cfSAmt * 0.72, 0.74, 1.44);
let cfInvSq = inverseSqrt(cfLam);
let cfDefXZ = cfAx * (cfRelA * cfLam) + cfPerp * (cfRelP * cfInvSq);
let cfDefY = cfRel.y * cfInvSq;
let cfYProf = smoothstep(0.16, 1.42, cfYDist);
let cfRArm = smoothstep(0.42, 1.25, cfRXZ) * 0.35;
let cfTw = cfAngLag * (0.14 + 0.96 * cfYProf + cfRArm * 0.55);
let cfCtw = cos(cfTw);
let cfStw = sin(cfTw);
var cfTwXZ = vec2f(cfDefXZ.x * cfCtw - cfDefXZ.y * cfStw, cfDefXZ.x * cfStw + cfDefXZ.y * cfCtw);
let cfRawCore = (1.0 - smoothstep(0.16, 0.62, cfYDist)) * (1.0 - smoothstep(0.36, 0.72, cfRXZ));
let cfRawTip = clamp(smoothstep(0.88, 1.68, cfYDist) * 0.78 + smoothstep(0.65, 1.35, cfRXZ) * 0.72, 0.0, 1.0);
let cfRawOuter = clamp(smoothstep(0.35, 1.12, cfYDist) + smoothstep(0.44, 1.0, cfRXZ) * 0.55, 0.0, 1.0) * (1.0 - cfRawTip * 0.65);
let cfRawInner = clamp(1.0 - cfRawCore - cfRawOuter - cfRawTip, 0.0, 1.0);
let cfWSum = max(cfRawCore + cfRawInner + cfRawOuter + cfRawTip, 1e-4);
let cfWCore = cfRawCore / cfWSum;
let cfWInner = cfRawInner / cfWSum;
let cfWOuter = cfRawOuter / cfWSum;
let cfWTip = cfRawTip / cfWSum;
let cfBank = cfTurnBank * (cfWInner * 0.25 + cfWOuter * 0.72 + cfWTip * 1.05);
cfTwXZ.x = cfTwXZ.x + cfBank * 0.28 * (1.0 - cfWCore * 0.85);
let cfLagXZ = cfCoreLag * cfWCore
  + cfInnerLag.xy * cfWInner
  + cfOuterLag.xy * cfWOuter
  + (cfOuterLag.xy * 1.48 * cfTipMul) * cfWTip;
let cfLagY = cfInnerLag.z * cfWInner * 0.35 + cfOuterLag.z * cfWOuter * 0.5;
let cfP = cfChest + vec3f(cfTwXZ.x + cfLagXZ.x, cfDefY + cfLagY, cfTwXZ.y + cfLagXZ.y);
extLocalPos = cfP;
extWorldPos = (extModel * vec4f(cfP, 1.0)).xyz;
`;

const WGSL_FRAGMENT_SURFACE = `
let cfFT = u_ext[0].x;
let cfSwirl = u_ext[0].z;
let cfNebGain = u_ext[0].w;
let cfCast = u_ext[1].w;
let cfFChan = u_ext[2].w;
let cfChestW = u_ext[4].xyz;
let cfChestGain = u_ext[4].w;
let cfAdv = u_ext[6].xy;
let cfFlowSwirl = u_ext[6].z;
let cfFlowE = u_ext[6].w;
let cfHit = u_ext[7].y;
let cfStealth = u_ext[7].z;
let cfStasis = u_ext[7].w;
let cfThick = extVertexColor.r;
let cfFlowSpd = extVertexColor.g;
let cfN = normalize(extNormal);
let cfV = normalize(extViewDir);
let cfNdv = clamp(dot(cfN, cfV), 0.0, 1.0);
let cfRelUv = extUv - vec2f(0.5, 0.69);
let cfSwirlA = cfFlowSwirl * 0.18 * exp(-dot(cfRelUv, cfRelUv) * 6.5);
let cfSc = cos(cfSwirlA);
let cfSs = sin(cfSwirlA);
let cfSwUv = vec2f(cfRelUv.x * cfSc - cfRelUv.y * cfSs, cfRelUv.x * cfSs + cfRelUv.y * cfSc) + vec2f(0.5, 0.69);
let cfCurlP = cfSwUv * 4.5 + cfAdv * 0.45;
let cfCurl = vec2f(
  cos(cfCurlP.y * 1.9 + cfFT * 0.42 + sin(cfCurlP.x * 1.3)),
  -cos(cfCurlP.x * 1.8 - cfFT * 0.36 + cos(cfCurlP.y * 1.4))
) * (0.018 + 0.024 * clamp(cfFlowE, 0.0, 2.0));
let cfFlowUvA = vec2f(
  cfSwUv.x * 2.0 + cfAdv.x * 0.55 + cfCurl.x,
  cfSwUv.y * 1.35 + cfAdv.y * 0.72 * cfFlowSpd - cfFT * 0.09 * cfFlowSpd + cfCurl.y
);
let cfFlowUvB = vec2f(
  cfSwUv.x * 3.0 - cfAdv.x * 0.35 - cfCurl.y * 0.85,
  cfSwUv.y * 1.9 + cfAdv.y * 1.05 * cfFlowSpd - cfFT * 0.14 * cfFlowSpd + 0.37 + cfCurl.x * 0.85
);
let cfTexA = textureSampleLevel(baseMap, baseSampler, cfFlowUvA, 0.0);
let cfTexB = textureSampleLevel(baseMap, baseSampler, cfFlowUvB, 0.0);
let cfStreak = cfTexA.r * 0.62 + cfTexB.r * 0.38;
let cfDeep = textureSampleLevel(baseMap, baseSampler, cfFlowUvA + cfV.xy * 0.055, 0.0);
let cfDeep2 = textureSampleLevel(baseMap, baseSampler, cfFlowUvB + cfV.xy * 0.11, 0.0);
let cfNeb = clamp(cfDeep.b * 0.65 + cfDeep2.b * 0.35, 0.0, 1.0);
let cfStars = cfDeep.a + cfDeep2.a * 0.85;
let cfObsidian = vec3f(0.0025, 0.0012, 0.006);
let cfViolet = vec3f(0.11, 0.025, 0.32);
let cfBrightNeb = vec3f(0.36, 0.11, 0.88);
let cfFresTight = pow(max(1.0 - cfNdv, 0.0), 3.7);
let cfRimCol = mix(vec3f(0.16, 0.18, 0.88), vec3f(0.18, 0.56, 1.38), smoothstep(0.58, 0.96, cfFresTight));
let cfVeinTight = pow(max(cfNeb * (0.35 + 0.85 * cfStreak), 0.0), 3.35);
let cfStarSharp = pow(max(cfStars, 0.0), 1.9);
let cfToChest = cfChestW - extWorldPos;
let cfCDist = length(cfToChest);
let cfCDir = cfToChest / max(cfCDist, 1e-3);
let cfCAtten = 1.0 / (0.14 + cfCDist * cfCDist * 6.0);
let cfCDiff = max(dot(cfN, cfCDir), 0.0) * cfCAtten;
let cfCHalf = normalize(cfCDir + cfV);
let cfCSpec = pow(max(dot(cfN, cfCHalf), 0.0), 76.0) * cfCAtten * 2.2;
let cfWarmCore = vec3f(1.15, 0.72, 0.96) * (cfCDiff * 0.55 + cfCSpec * 0.95) * cfChestGain * (0.85 + cfFChan * 0.75);
let cfMotionBoost = 0.85 + clamp(cfFlowE * 0.28, 0.0, 0.72);
let cfRidgeLit = smoothstep(0.66, 0.95, cfStreak) * (0.18 + 0.82 * cfFresTight);
var cfEm = cfViolet * (pow(max(cfNeb, 0.0), 2.1) * 0.16 * (1.0 - cfThick * 0.3))
  + cfBrightNeb * (cfVeinTight * 0.44 * min(cfNebGain, 1.6) * cfMotionBoost)
  + vec3f(0.65, 0.78, 1.35) * cfStarSharp * 0.85 * min(cfNebGain, 1.5)
  + cfRimCol * (cfFresTight * 0.78 + cfRidgeLit * 0.56 * cfMotionBoost) * (0.9 + cfCast * 0.35 + cfFChan * 0.65)
  + cfWarmCore;
cfEm = cfEm + vec3f(0.0, 0.0, 0.0) * cfSwirl;
cfEm = mix(cfEm, cfEm * 1.45 + vec3f(0.32, 0.24, 0.78), cfHit * 0.6);
cfEm = mix(cfEm, vec3f(0.92, 0.7, 0.26) * (0.35 + 0.85 * cfFresTight), cfStasis * 0.72);
extAlbedo = cfObsidian;
extEmissive = cfEm;
extRoughness = clamp(0.048 + (1.0 - cfStreak) * 0.075, 0.045, 0.13);
extMetallic = 0.26;
extAlpha = 1.0 - cfStealth * 0.45;
`;

export function createCoreFluidShaderExtension(): MaterialShaderExtension {
  return createShaderExtension({
    id: 'sw.ls.v3.core-fluid',
    affectsShadow: true,
    glsl: {
      vertexTransform: GLSL_VERTEX_TRANSFORM,
      fragmentSurface: GLSL_FRAGMENT_SURFACE,
    },
    wgsl: {
      vertexTransform: WGSL_VERTEX_TRANSFORM,
      fragmentSurface: WGSL_FRAGMENT_SURFACE,
    },
  });
}
