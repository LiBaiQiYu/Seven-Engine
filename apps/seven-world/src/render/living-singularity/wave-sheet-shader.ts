import { createShaderExtension, type MaterialShaderExtension } from '@ure/renderer-core';

/**
 * Dual-backend (GLSL ES 3.00 & WGSL) V3 optical refraction shader extension for
 * Layers 2 & 3: 11 concave wave sheets, scythe crest, pierced tail hook & asymmetric arms.
 *
 * Applies per-sheet counter-rotation / combat motion FIRST, then runs the unified
 * 4-zone volume-preserving `BodyDeformation` field (higher outer/tip mobility),
 * and feeds `FluidMotionField` curl-noise velocity advection into dual-phase UVs.
 * Shared `u_ext[0..7]` matches `core-fluid-shader.ts`.
 */

const GLSL_VERTEX_TRANSFORM = `
float wsT = u_ext[0].x;
float wsMorph = u_ext[0].y;
vec2 wsCoreLag = u_ext[1].xy;
float wsTurnBank = u_ext[1].z;
float wsCast = u_ext[1].w;
vec3 wsInnerLag = u_ext[2].xyz;
float wsChan = u_ext[2].w;
vec3 wsOuterLag = u_ext[3].xyz;
float wsTipMul = u_ext[3].w;
vec2 wsSDir = u_ext[5].xy;
float wsSAmt = u_ext[5].z;
float wsAngLag = u_ext[5].w;
float wsAtk = u_ext[7].x;
float wsId = floor(extUv.y + 0.0002);
float wsV = fract(extUv.y);
vec3 wsP = extLocalPos;
float wsWaveA = sin(wsT * 0.92 + wsId * 1.7 + wsV * 4.2);
float wsWaveB = cos(wsT * 1.488 - wsId * 2.3 + extUv.x * 3.1);
float wsWaveC = sin(wsT * 2.13 + wsV * 6.5);
float wsRotY = 0.0;
if (wsId >= 2.5 && wsId <= 6.5) {
  float wsDir = mod(wsId, 2.0) < 0.5 ? 1.0 : -1.0;
  wsRotY = wsDir * (wsT * (0.42 + (wsId - 3.0) * 0.09) + wsV * 0.55) * wsMorph
    + wsDir * wsChan * (wsT * 2.6 + wsV * 1.4);
  float wsRad = 1.0 + (wsWaveA * 0.12 + wsWaveB * 0.05) * wsMorph * wsV + wsChan * 0.42 * wsV;
  wsP.x *= wsRad;
  wsP.z *= wsRad;
} else if (wsId < 0.5) {
  wsP.x += (wsWaveA * 0.12 + wsWaveC * 0.04) * wsV * wsMorph;
  wsP.y += wsWaveB * 0.07 * wsV * wsMorph;
  wsP.z += wsWaveB * 0.09 * wsV * wsMorph;
} else if (wsId >= 0.5 && wsId <= 2.5) {
  float wsSide = wsId < 1.5 ? 1.0 : -1.0;
  wsP.x += wsSide * (wsWaveA * 0.1 + wsCast * 0.18 + wsChan * 0.42) * wsV;
  wsP.y += (wsWaveB * 0.08 + wsChan * 0.28) * wsV;
  wsP.z += wsWaveC * 0.08 * wsV;
} else if (wsId >= 6.5 && wsId <= 8.5) {
  float wsTailS = wsId < 7.5 ? 1.0 : -1.0;
  wsRotY = wsTailS * (wsWaveA * 0.18 + wsChan * wsT * 2.1) * wsMorph;
  wsP.x += wsTailS * wsWaveB * 0.1 * wsV;
  wsP.y += wsWaveC * 0.07 * wsV;
} else {
  float wsArmS = wsId < 9.5 ? 1.0 : -1.0;
  float wsArmBreath = sin(wsT * 0.85 + wsArmS * 1.45) * wsMorph;
  wsP.x += wsArmS * (wsCast * 0.2 + wsArmBreath * 0.1 + wsChan * 0.65) * wsV;
  wsP.y += (wsWaveA * 0.08 + wsChan * 0.48 + wsArmBreath * 0.07) * wsV;
  wsP.z += wsAtk * 0.95 * wsV + wsWaveB * 0.08 * wsV;
  wsRotY = wsArmS * wsChan * (wsT * 3.1 + wsV * 1.8);
}
float wsCr = cos(wsRotY);
float wsSr = sin(wsRotY);
wsP = vec3(wsP.x * wsCr - wsP.z * wsSr, wsP.y, wsP.x * wsSr + wsP.z * wsCr);
// Exact det(J)=1 3-factor incompressible motion deformation (outer wave sheets & arms whip dynamically!)
vec3 wsChest = vec3(0.0, 1.9, 0.26);
vec3 wsRel = wsP - wsChest;
float wsYDist = abs(wsRel.y);
float wsRXZ = length(wsRel.xz);
float wsSLen = max(length(wsSDir), 1e-4);
vec2 wsAx = wsSDir / wsSLen;
vec2 wsPerp = vec2(-wsAx.y, wsAx.x);
float wsRelA = dot(wsRel.xz, wsAx);
float wsRelP = dot(wsRel.xz, wsPerp);
float wsLam = clamp(1.0 + wsSAmt * 0.76, 0.72, 1.46);
float wsInvSq = inversesqrt(wsLam);
vec2 wsDefXZ = wsAx * (wsRelA * wsLam) + wsPerp * (wsRelP * wsInvSq);
float wsDefY = wsRel.y * wsInvSq;
float wsYProf = smoothstep(0.16, 1.42, wsYDist);
float wsRArm = smoothstep(0.4, 1.2, wsRXZ) * 0.45 + wsV * 0.22;
float wsTw = wsAngLag * (0.14 + 0.98 * wsYProf + wsRArm * 0.62);
float wsCtw = cos(wsTw);
float wsStw = sin(wsTw);
vec2 wsTwXZ = vec2(wsDefXZ.x * wsCtw - wsDefXZ.y * wsStw, wsDefXZ.x * wsStw + wsDefXZ.y * wsCtw);
float wsRawCore = (1.0 - smoothstep(0.16, 0.62, wsYDist)) * (1.0 - smoothstep(0.36, 0.72, wsRXZ));
float wsRawTip = clamp(smoothstep(0.84, 1.62, wsYDist) * (0.55 + 0.45 * wsV) + smoothstep(0.6, 1.28, wsRXZ) * 0.82, 0.0, 1.0);
float wsRawOuter = clamp(smoothstep(0.32, 1.08, wsYDist) + smoothstep(0.4, 0.96, wsRXZ) * 0.6, 0.0, 1.0) * (1.0 - wsRawTip * 0.65);
float wsRawInner = clamp(1.0 - wsRawCore - wsRawOuter - wsRawTip, 0.0, 1.0);
float wsWSum = max(wsRawCore + wsRawInner + wsRawOuter + wsRawTip, 1e-4);
float wsWCore = wsRawCore / wsWSum;
float wsWInner = wsRawInner / wsWSum;
float wsWOuter = wsRawOuter / wsWSum;
float wsWTip = wsRawTip / wsWSum;
float wsBank = wsTurnBank * (wsWInner * 0.28 + wsWOuter * 0.78 + wsWTip * 1.15);
wsTwXZ.x += wsBank * 0.3 * (1.0 - wsWCore * 0.85);
vec2 wsLagXZ = wsCoreLag * wsWCore
  + wsInnerLag.xy * wsWInner
  + wsOuterLag.xy * wsWOuter
  + (wsOuterLag.xy * 1.54 * wsTipMul) * wsWTip;
float wsLagY = wsInnerLag.z * wsWInner * 0.35 + wsOuterLag.z * wsWOuter * 0.52;
wsP = wsChest + vec3(wsTwXZ.x + wsLagXZ.x, wsDefY + wsLagY, wsTwXZ.y + wsLagXZ.y);
extLocalPos = wsP;
extWorldPos = (extModel * vec4(wsP, 1.0)).xyz;
`;

const GLSL_FRAGMENT_SURFACE = `
float wsFT = u_ext[0].x;
float wsSwirl = u_ext[0].z;
float wsNebGain = u_ext[0].w;
float wsCast = u_ext[1].w;
float wsFChan = u_ext[2].w;
vec3 wsChestW = u_ext[4].xyz;
float wsChestGain = u_ext[4].w;
vec2 wsAdv = u_ext[6].xy;
float wsFlowSwirl = u_ext[6].z;
float wsFlowE = u_ext[6].w;
float wsHit = u_ext[7].y;
float wsStealth = u_ext[7].z;
float wsStasis = u_ext[7].w;
float wsId = floor(extUv.y + 0.0002);
float wsV = fract(extUv.y);
float wsThick = extVertexColor.r;
float wsFlowSpd = extVertexColor.g;
float wsTearMask = extVertexColor.a;
// Curl-noise domain warp & motion-coupled reverse advection
vec2 wsCurlP = vec2(extUv.x * 3.8 + wsId * 0.7, wsV * 4.2) + wsAdv * 0.45;
vec2 wsCurl = vec2(
  cos(wsCurlP.y * 1.8 + wsFT * 0.55 + wsFlowSwirl * 0.2),
  -cos(wsCurlP.x * 1.7 - wsFT * 0.48 + wsFlowSwirl * 0.16)
) * (0.016 + 0.028 * clamp(wsFlowE, 0.0, 2.0));
vec2 wsUvA = vec2(
  extUv.x * 1.35 + wsId * 0.19 + wsAdv.x * 0.52 + wsCurl.x,
  wsV * 1.25 + wsAdv.y * 0.78 * wsFlowSpd - wsFT * 0.12 * wsFlowSpd + wsCurl.y
);
vec2 wsUvB = vec2(
  extUv.x * 2.15 - wsId * 0.13 - wsAdv.x * 0.34 - wsCurl.y * 0.85,
  wsV * 1.85 + wsAdv.y * 1.12 * wsFlowSpd - wsFT * 0.2 * wsFlowSpd + 0.41 + wsCurl.x * 0.85
);
vec4 wsTA = textureLod(u_baseColorMap, wsUvA, 0.0);
vec4 wsTB = textureLod(u_baseColorMap, wsUvB, 0.0);
float wsStreak = wsTA.r * 0.62 + wsTB.r * 0.38;
float wsCell = wsTA.g * 0.68 + wsTB.g * 0.32;
float wsTearBreath = 0.06 * sin(wsFT * 0.85 + wsId * 1.9) + clamp(wsFlowE * 0.05, 0.0, 0.09);
float wsTearCut = (wsTearMask * (0.56 + wsTearBreath + wsFChan * 0.12)) - 0.04;
float wsEdge = wsCell - wsTearCut;
float wsHoleAlpha = wsTearMask > 0.08 ? smoothstep(-0.02, 0.07, wsEdge) : 1.0;
// Feather wave-sheet borders to 0 while keeping arms/claws solid
float wsIsArm = wsId >= 8.5 ? 1.0 : 0.0;
float wsEdgeU = smoothstep(0.02, 0.26, extUv.x) * (1.0 - smoothstep(0.74, 0.98, extUv.x));
float wsArmEdgeU = smoothstep(0.0, 0.16, extUv.x) * (1.0 - smoothstep(0.84, 1.0, extUv.x));
float wsRootFade = mix(smoothstep(0.0, 0.14, wsV), 1.0, wsIsArm);
float wsTipFade = 1.0 - smoothstep(mix(0.64, 0.86, wsIsArm), 1.0, wsV);
float wsAlpha = wsHoleAlpha * mix(wsEdgeU * wsEdgeU, wsArmEdgeU, wsIsArm) * wsRootFade * wsTipFade;
float wsTearRim = wsTearMask > 0.08 ? (1.0 - smoothstep(0.0, 0.11, abs(wsEdge))) * wsHoleAlpha : 0.0;
vec3 wsN = normalize(extNormal);
vec3 wsVdir = normalize(extViewDir);
float wsNdv = clamp(abs(dot(wsN, wsVdir)), 0.0, 1.0);
float wsFres = pow(max(1.0 - wsNdv, 0.0), 3.35);
vec4 wsNebA = textureLod(u_baseColorMap, wsUvA + wsVdir.xy * 0.05, 0.0);
vec4 wsNebB = textureLod(u_baseColorMap, wsUvB + wsVdir.xy * 0.1, 0.0);
float wsNeb = clamp(wsNebA.b * 0.6 + wsNebB.b * 0.4, 0.0, 1.0);
float wsVein = pow(max(wsNeb * (0.35 + 0.85 * wsStreak), 0.0), 3.25);
float wsStars = pow(max(wsNebA.a + wsNebB.a * 0.6, 0.0), 1.9);
vec3 wsObsidian = vec3(0.003, 0.0014, 0.008);
vec3 wsDeepViolet = vec3(0.12, 0.03, 0.36);
vec3 wsBrightNeb = vec3(0.4, 0.13, 0.94);
vec3 wsRimCol = mix(vec3(0.18, 0.2, 0.92), vec3(0.2, 0.62, 1.38), smoothstep(0.46, 0.94, wsFres + wsTearRim * 0.55));
vec3 wsToChest = wsChestW - extWorldPos;
float wsCDist = length(wsToChest);
vec3 wsCDir = wsToChest / max(wsCDist, 1e-3);
float wsCAtten = 1.0 / (0.14 + wsCDist * wsCDist * 4.2);
float wsCDiff = abs(dot(wsN, wsCDir)) * wsCAtten;
vec3 wsWarm = vec3(1.18, 0.72, 1.02) * wsCDiff * wsChestGain * (0.62 + wsFChan * 0.9);
float wsMotionBoost = 0.85 + clamp(wsFlowE * 0.32, 0.0, 0.85);
float wsRidgeSpec = smoothstep(0.66, 0.95, wsStreak) * (0.2 + 0.8 * wsFres);
vec3 wsEm = wsDeepViolet * (pow(max(wsNeb, 0.0), 1.9) * 0.2 * (1.0 - wsThick * 0.35))
  + wsBrightNeb * (clamp(wsVein, 0.0, 1.0) * 0.48 * min(wsNebGain, 1.6) * wsMotionBoost)
  + vec3(0.68, 0.8, 1.35) * wsStars * 0.9 * min(wsNebGain, 1.5)
  + wsRimCol * (wsFres * 0.72 + wsTearRim * 0.84 * wsMotionBoost + wsRidgeSpec * 0.54 * wsMotionBoost) * (0.85 + wsCast * 0.35 + wsFChan * 0.7)
  + wsWarm;
wsEm += vec3(0.0, 0.0, 0.0) * wsSwirl;
wsEm = mix(wsEm, wsEm * 1.45 + vec3(0.32, 0.24, 0.78), wsHit * 0.58);
wsEm = mix(wsEm, vec3(0.92, 0.7, 0.26) * (0.35 + 0.85 * wsFres), wsStasis * 0.72);
extAlbedo = wsObsidian;
extEmissive = wsEm;
extRoughness = clamp(0.048 + (1.0 - wsStreak) * 0.07, 0.045, 0.13);
extMetallic = 0.24;
extTransmission = clamp((0.06 + (1.0 - wsThick) * 0.26 + wsTearRim * 0.1) * (1.0 - wsStasis * 0.5), 0.04, 0.42);
extThickness = clamp(0.28 + wsThick * 1.1, 0.18, 1.4);
extAlpha = clamp(wsAlpha * (1.0 - wsStealth * 0.52), 0.0, 1.0);
`;

const WGSL_VERTEX_TRANSFORM = `
let wsT = u_ext[0].x;
let wsMorph = u_ext[0].y;
let wsCoreLag = u_ext[1].xy;
let wsTurnBank = u_ext[1].z;
let wsCast = u_ext[1].w;
let wsInnerLag = u_ext[2].xyz;
let wsChan = u_ext[2].w;
let wsOuterLag = u_ext[3].xyz;
let wsTipMul = u_ext[3].w;
let wsSDir = u_ext[5].xy;
let wsSAmt = u_ext[5].z;
let wsAngLag = u_ext[5].w;
let wsAtk = u_ext[7].x;
let wsId = floor(extUv.y + 0.0002);
let wsV = fract(extUv.y);
var wsP = extLocalPos;
let wsWaveA = sin(wsT * 0.92 + wsId * 1.7 + wsV * 4.2);
let wsWaveB = cos(wsT * 1.488 - wsId * 2.3 + extUv.x * 3.1);
let wsWaveC = sin(wsT * 2.13 + wsV * 6.5);
var wsRotY: f32 = 0.0;
if (wsId >= 2.5 && wsId <= 6.5) {
  let wsDir = select(-1.0, 1.0, (wsId - floor(wsId * 0.5) * 2.0) < 0.5);
  wsRotY = wsDir * (wsT * (0.42 + (wsId - 3.0) * 0.09) + wsV * 0.55) * wsMorph
    + wsDir * wsChan * (wsT * 2.6 + wsV * 1.4);
  let wsRad = 1.0 + (wsWaveA * 0.12 + wsWaveB * 0.05) * wsMorph * wsV + wsChan * 0.42 * wsV;
  wsP.x = wsP.x * wsRad;
  wsP.z = wsP.z * wsRad;
} else if (wsId < 0.5) {
  wsP.x = wsP.x + (wsWaveA * 0.12 + wsWaveC * 0.04) * wsV * wsMorph;
  wsP.y = wsP.y + wsWaveB * 0.07 * wsV * wsMorph;
  wsP.z = wsP.z + wsWaveB * 0.09 * wsV * wsMorph;
} else if (wsId >= 0.5 && wsId <= 2.5) {
  let wsSide = select(-1.0, 1.0, wsId < 1.5);
  wsP.x = wsP.x + wsSide * (wsWaveA * 0.1 + wsCast * 0.18 + wsChan * 0.42) * wsV;
  wsP.y = wsP.y + (wsWaveB * 0.08 + wsChan * 0.28) * wsV;
  wsP.z = wsP.z + wsWaveC * 0.08 * wsV;
} else if (wsId >= 6.5 && wsId <= 8.5) {
  let wsTailS = select(-1.0, 1.0, wsId < 7.5);
  wsRotY = wsTailS * (wsWaveA * 0.18 + wsChan * wsT * 2.1) * wsMorph;
  wsP.x = wsP.x + wsTailS * wsWaveB * 0.1 * wsV;
  wsP.y = wsP.y + wsWaveC * 0.07 * wsV;
} else {
  let wsArmS = select(-1.0, 1.0, wsId < 9.5);
  let wsArmBreath = sin(wsT * 0.85 + wsArmS * 1.45) * wsMorph;
  wsP.x = wsP.x + wsArmS * (wsCast * 0.2 + wsArmBreath * 0.1 + wsChan * 0.65) * wsV;
  wsP.y = wsP.y + (wsWaveA * 0.08 + wsChan * 0.48 + wsArmBreath * 0.07) * wsV;
  wsP.z = wsP.z + wsAtk * 0.95 * wsV + wsWaveB * 0.08 * wsV;
  wsRotY = wsArmS * wsChan * (wsT * 3.1 + wsV * 1.8);
}
let wsCr = cos(wsRotY);
let wsSr = sin(wsRotY);
wsP = vec3f(wsP.x * wsCr - wsP.z * wsSr, wsP.y, wsP.x * wsSr + wsP.z * wsCr);
let wsChest = vec3f(0.0, 1.9, 0.26);
let wsRel = wsP - wsChest;
let wsYDist = abs(wsRel.y);
let wsRXZ = length(wsRel.xz);
let wsSLen = max(length(wsSDir), 1e-4);
let wsAx = wsSDir / wsSLen;
let wsPerp = vec2f(-wsAx.y, wsAx.x);
let wsRelA = dot(wsRel.xz, wsAx);
let wsRelP = dot(wsRel.xz, wsPerp);
let wsLam = clamp(1.0 + wsSAmt * 0.76, 0.72, 1.46);
let wsInvSq = inverseSqrt(wsLam);
let wsDefXZ = wsAx * (wsRelA * wsLam) + wsPerp * (wsRelP * wsInvSq);
let wsDefY = wsRel.y * wsInvSq;
let wsYProf = smoothstep(0.16, 1.42, wsYDist);
let wsRArm = smoothstep(0.4, 1.2, wsRXZ) * 0.45 + wsV * 0.22;
let wsTw = wsAngLag * (0.14 + 0.98 * wsYProf + wsRArm * 0.62);
let wsCtw = cos(wsTw);
let wsStw = sin(wsTw);
var wsTwXZ = vec2f(wsDefXZ.x * wsCtw - wsDefXZ.y * wsStw, wsDefXZ.x * wsStw + wsDefXZ.y * wsCtw);
let wsRawCore = (1.0 - smoothstep(0.16, 0.62, wsYDist)) * (1.0 - smoothstep(0.36, 0.72, wsRXZ));
let wsRawTip = clamp(smoothstep(0.84, 1.62, wsYDist) * (0.55 + 0.45 * wsV) + smoothstep(0.6, 1.28, wsRXZ) * 0.82, 0.0, 1.0);
let wsRawOuter = clamp(smoothstep(0.32, 1.08, wsYDist) + smoothstep(0.4, 0.96, wsRXZ) * 0.6, 0.0, 1.0) * (1.0 - wsRawTip * 0.65);
let wsRawInner = clamp(1.0 - wsRawCore - wsRawOuter - wsRawTip, 0.0, 1.0);
let wsWSum = max(wsRawCore + wsRawInner + wsRawOuter + wsRawTip, 1e-4);
let wsWCore = wsRawCore / wsWSum;
let wsWInner = wsRawInner / wsWSum;
let wsWOuter = wsRawOuter / wsWSum;
let wsWTip = wsRawTip / wsWSum;
let wsBank = wsTurnBank * (wsWInner * 0.28 + wsWOuter * 0.78 + wsWTip * 1.15);
wsTwXZ.x = wsTwXZ.x + wsBank * 0.3 * (1.0 - wsWCore * 0.85);
let wsLagXZ = wsCoreLag * wsWCore
  + wsInnerLag.xy * wsWInner
  + wsOuterLag.xy * wsWOuter
  + (wsOuterLag.xy * 1.54 * wsTipMul) * wsWTip;
let wsLagY = wsInnerLag.z * wsWInner * 0.35 + wsOuterLag.z * wsWOuter * 0.52;
wsP = wsChest + vec3f(wsTwXZ.x + wsLagXZ.x, wsDefY + wsLagY, wsTwXZ.y + wsLagXZ.y);
extLocalPos = wsP;
extWorldPos = (extModel * vec4f(wsP, 1.0)).xyz;
`;

const WGSL_FRAGMENT_SURFACE = `
let wsFT = u_ext[0].x;
let wsSwirl = u_ext[0].z;
let wsNebGain = u_ext[0].w;
let wsCast = u_ext[1].w;
let wsFChan = u_ext[2].w;
let wsChestW = u_ext[4].xyz;
let wsChestGain = u_ext[4].w;
let wsAdv = u_ext[6].xy;
let wsFlowSwirl = u_ext[6].z;
let wsFlowE = u_ext[6].w;
let wsHit = u_ext[7].y;
let wsStealth = u_ext[7].z;
let wsStasis = u_ext[7].w;
let wsId = floor(extUv.y + 0.0002);
let wsV = fract(extUv.y);
let wsThick = extVertexColor.r;
let wsFlowSpd = extVertexColor.g;
let wsTearMask = extVertexColor.a;
let wsCurlP = vec2f(extUv.x * 3.8 + wsId * 0.7, wsV * 4.2) + wsAdv * 0.45;
let wsCurl = vec2f(
  cos(wsCurlP.y * 1.8 + wsFT * 0.55 + wsFlowSwirl * 0.2),
  -cos(wsCurlP.x * 1.7 - wsFT * 0.48 + wsFlowSwirl * 0.16)
) * (0.016 + 0.028 * clamp(wsFlowE, 0.0, 2.0));
let wsUvA = vec2f(
  extUv.x * 1.35 + wsId * 0.19 + wsAdv.x * 0.52 + wsCurl.x,
  wsV * 1.25 + wsAdv.y * 0.78 * wsFlowSpd - wsFT * 0.12 * wsFlowSpd + wsCurl.y
);
let wsUvB = vec2f(
  extUv.x * 2.15 - wsId * 0.13 - wsAdv.x * 0.34 - wsCurl.y * 0.85,
  wsV * 1.85 + wsAdv.y * 1.12 * wsFlowSpd - wsFT * 0.2 * wsFlowSpd + 0.41 + wsCurl.x * 0.85
);
let wsTA = textureSampleLevel(baseMap, baseSampler, wsUvA, 0.0);
let wsTB = textureSampleLevel(baseMap, baseSampler, wsUvB, 0.0);
let wsStreak = wsTA.r * 0.62 + wsTB.r * 0.38;
let wsCell = wsTA.g * 0.68 + wsTB.g * 0.32;
let wsTearBreath = 0.06 * sin(wsFT * 0.85 + wsId * 1.9) + clamp(wsFlowE * 0.05, 0.0, 0.09);
let wsTearCut = (wsTearMask * (0.56 + wsTearBreath + wsFChan * 0.12)) - 0.04;
let wsEdge = wsCell - wsTearCut;
let wsHoleAlpha = select(1.0, smoothstep(-0.02, 0.07, wsEdge), wsTearMask > 0.08);
let wsIsArm = select(0.0, 1.0, wsId >= 8.5);
let wsEdgeU = smoothstep(0.02, 0.26, extUv.x) * (1.0 - smoothstep(0.74, 0.98, extUv.x));
let wsArmEdgeU = smoothstep(0.0, 0.16, extUv.x) * (1.0 - smoothstep(0.84, 1.0, extUv.x));
let wsRootFade = mix(smoothstep(0.0, 0.14, wsV), 1.0, wsIsArm);
let wsTipFade = 1.0 - smoothstep(mix(0.64, 0.86, wsIsArm), 1.0, wsV);
let wsAlpha = wsHoleAlpha * mix(wsEdgeU * wsEdgeU, wsArmEdgeU, wsIsArm) * wsRootFade * wsTipFade;
let wsTearRim = select(0.0, (1.0 - smoothstep(0.0, 0.11, abs(wsEdge))) * wsHoleAlpha, wsTearMask > 0.08);
let wsN = normalize(extNormal);
let wsVdir = normalize(extViewDir);
let wsNdv = clamp(abs(dot(wsN, wsVdir)), 0.0, 1.0);
let wsFres = pow(max(1.0 - wsNdv, 0.0), 3.35);
let wsNebA = textureSampleLevel(baseMap, baseSampler, wsUvA + wsVdir.xy * 0.05, 0.0);
let wsNebB = textureSampleLevel(baseMap, baseSampler, wsUvB + wsVdir.xy * 0.1, 0.0);
let wsNeb = clamp(wsNebA.b * 0.6 + wsNebB.b * 0.4, 0.0, 1.0);
let wsVein = pow(max(wsNeb * (0.35 + 0.85 * wsStreak), 0.0), 3.25);
let wsStars = pow(max(wsNebA.a + wsNebB.a * 0.6, 0.0), 1.9);
let wsObsidian = vec3f(0.003, 0.0014, 0.008);
let wsDeepViolet = vec3f(0.12, 0.03, 0.36);
let wsBrightNeb = vec3f(0.4, 0.13, 0.94);
let wsRimCol = mix(vec3f(0.18, 0.2, 0.92), vec3f(0.2, 0.62, 1.38), smoothstep(0.46, 0.94, wsFres + wsTearRim * 0.55));
let wsToChest = wsChestW - extWorldPos;
let wsCDist = length(wsToChest);
let wsCDir = wsToChest / max(wsCDist, 1e-3);
let wsCAtten = 1.0 / (0.14 + wsCDist * wsCDist * 4.2);
let wsCDiff = abs(dot(wsN, wsCDir)) * wsCAtten;
let wsWarm = vec3f(1.18, 0.72, 1.02) * wsCDiff * wsChestGain * (0.62 + wsFChan * 0.9);
let wsMotionBoost = 0.85 + clamp(wsFlowE * 0.32, 0.0, 0.85);
let wsRidgeSpec = smoothstep(0.66, 0.95, wsStreak) * (0.2 + 0.8 * wsFres);
var wsEm = wsDeepViolet * (pow(max(wsNeb, 0.0), 1.9) * 0.2 * (1.0 - wsThick * 0.35))
  + wsBrightNeb * (clamp(wsVein, 0.0, 1.0) * 0.48 * min(wsNebGain, 1.6) * wsMotionBoost)
  + vec3f(0.68, 0.8, 1.35) * wsStars * 0.9 * min(wsNebGain, 1.5)
  + wsRimCol * (wsFres * 0.72 + wsTearRim * 0.84 * wsMotionBoost + wsRidgeSpec * 0.54 * wsMotionBoost) * (0.85 + wsCast * 0.35 + wsFChan * 0.7)
  + wsWarm;
wsEm = wsEm + vec3f(0.0, 0.0, 0.0) * wsSwirl;
wsEm = mix(wsEm, wsEm * 1.45 + vec3f(0.32, 0.24, 0.78), wsHit * 0.58);
wsEm = mix(wsEm, vec3f(0.92, 0.7, 0.26) * (0.35 + 0.85 * wsFres), wsStasis * 0.72);
extAlbedo = wsObsidian;
extEmissive = wsEm;
extRoughness = clamp(0.048 + (1.0 - wsStreak) * 0.07, 0.045, 0.13);
extMetallic = 0.24;
extTransmission = clamp((0.06 + (1.0 - wsThick) * 0.26 + wsTearRim * 0.1) * (1.0 - wsStasis * 0.5), 0.04, 0.42);
extThickness = clamp(0.28 + wsThick * 1.1, 0.18, 1.4);
extAlpha = clamp(wsAlpha * (1.0 - wsStealth * 0.52), 0.0, 1.0);
`;

export function createWaveSheetShaderExtension(): MaterialShaderExtension {
  return createShaderExtension({
    id: 'sw.ls.v3.wave-sheets',
    affectsShadow: false,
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
