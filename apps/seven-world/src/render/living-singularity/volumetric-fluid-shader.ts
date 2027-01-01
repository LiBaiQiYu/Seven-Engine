import { createShaderExtension, type MaterialShaderExtension } from '@ure/renderer-core';

/**
 * Dual-backend (GLSL ES 3.00 & WGSL) V9 World-Space Volumetric Wave Fluid + Screen-Space
 * Schwarzschild Gravitational Lensing & Geodesic Far-Side Accretion Arches.
 *
 * Strictly world-space: ZERO hero `yaw` transforms.
 * - Samples `216 x 288` (`6 x 6 = 36` slices of `36 x 48`) anisotropic fluid atlas.
 * - Streamline-aligned helical wave-crest relief + optical-thickness translucent wave edges.
 * - Samples `u_sceneColorCopy` via achromatic `refractionTint = (1,1,1)` & `ior = 2.25`
 *   to bend real background terrain, fountain, sky, and cliffs around the Einstein ring.
 * - Projects bent far-side rays onto the physical disk plane (`spinAxis`) so upper/lower
 *   lensed arches emerge edge-on and vanish naturally top-down (zero billboarding!).
 *
 * Shared `u_ext[0..7]` layout (32 floats):
 * - `u_ext[0]`: `(aabbMinX, aabbMinY, aabbMinZ, 1.0)`
 * - `u_ext[1]`: `(aabbMaxX, aabbMaxY, aabbMaxZ, simTime)`
 * - `u_ext[2]`: `(camWorldX, camWorldY, camWorldZ, raySteps)`
 * - `u_ext[3]`: `(coreWorldX, coreWorldY, coreWorldZ, cavityRadiusWorld)`
 * - `u_ext[4]`: `(flowAdvX, flowAdvY, diskSwirlPhase, renderStage)`
 * - `u_ext[5]`: `(castEnergy, channelEnergy, hitFlash, stealthFactor)`
 * - `u_ext[6]`: `(stasisFactor, diskGlowGain, nebulaGain, isoThreshold)`
 * - `u_ext[7]`: `(spinAxisX, spinAxisY, spinAxisZ, flowEnergy)`
 */

const GLSL_FRAGMENT_HEADER = `
vec4 vfSampleSlice(vec3 uvw, float sliceIdx) {
  float cols = 6.0;
  float rows = 6.0;
  float z = clamp(sliceIdx, 0.0, 35.0);
  float tx = mod(z, cols);
  float ty = floor(z / cols);
  vec2 halfTex = vec2(0.5 / 216.0, 0.5 / 288.0);
  vec2 uvMin = vec2(tx / cols, ty / rows) + halfTex;
  vec2 uvMax = vec2((tx + 1.0) / cols, (ty + 1.0) / rows) - halfTex;
  vec2 localUv = clamp(uvw.xy, vec2(0.0), vec2(1.0));
  vec2 atlasUv = mix(uvMin, uvMax, localUv);
  return textureLod(u_baseColorMap, atlasUv, 0.0);
}

vec4 vfSample3D(vec3 p, vec3 vmin, vec3 vmax) {
  vec3 uvw = (p - vmin) / max(vmax - vmin, vec3(0.01));
  if (uvw.x <= 0.0 || uvw.x >= 1.0 || uvw.y <= 0.0 || uvw.y >= 1.0 || uvw.z <= 0.0 || uvw.z >= 1.0) {
    return vec4(0.0, 0.5, 0.5, 0.0);
  }
  float zf = uvw.z * 35.0;
  float z0 = floor(zf);
  float z1 = min(35.0, z0 + 1.0);
  float fz = zf - z0;
  return mix(vfSampleSlice(uvw, z0), vfSampleSlice(uvw, z1), fz);
}

float vfGyroid(vec3 p) {
  return dot(sin(p), cos(p.yzx));
}

float vfHash3(vec3 p) {
  vec3 q = fract(p * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

float vfDetailNoise(vec3 p, float t, vec2 adv) {
  float ang = p.y * 1.95 - t * 0.36;
  float ca = cos(ang);
  float sa = sin(ang);
  vec3 sp = vec3(p.x * ca - p.z * sa, p.y * 0.72, p.x * sa + p.z * ca);
  vec3 drift = vec3(adv.x * 1.05, adv.y * 1.35 - t * 0.44, t * 0.24);
  vec3 p1 = sp * 3.2 + drift;
  float g1 = vfGyroid(p1) * 0.64;
  vec3 p2 = sp * 6.6 - drift * 1.28 + vec3(g1 * 0.82, -g1 * 0.52, g1 * 0.48);
  float g2 = vfGyroid(p2) * 0.36;
  return (g1 + g2) * 0.55;
}

float vfDensity(vec3 p, vec3 vmin, vec3 vmax, float t, vec2 adv, float iso, vec3 corePos, float cavityR, float stage) {
  vec3 dMin = p - vmin;
  vec3 dMax = vmax - p;
  float minEdgeDist = min(min(min(dMin.x, dMin.y), dMin.z), min(min(dMax.x, dMax.y), dMax.z));
  float edgeFade = smoothstep(0.0, 0.14, minEdgeDist);
  if (edgeFade <= 0.001) return -0.35;

  vec4 vox = vfSample3D(p, vmin, vmax);
  float phi = vox.r * edgeFade;
  if (phi <= 0.008) return -0.35;
  float energy = vox.a;
  vec3 relP = p - corePos;
  float ripple = vfDetailNoise(relP + vec3(vox.g - 0.5, vox.b - 0.5, 0.0) * 0.35, t, adv) * (0.052 + 0.042 * clamp(energy, 0.0, 1.0));
  float val = phi + ripple * edgeFade - iso;
  if (stage >= 1.5 && cavityR > 0.01) {
    float dc = length(relP);
    float vfCarveR = max(cavityR * 1.38, 0.22);
    float carve = smoothstep(vfCarveR, vfCarveR + 0.08, dc);
    val = mix(-0.28, val, carve);
  }
  return val;
}

vec3 vfCalcNormal(vec3 p, vec3 vmin, vec3 vmax, float t, vec2 adv, float iso, vec3 corePos, float cavityR, float stage) {
  float e = 0.052;
  vec2 k = vec2(1.0, -1.0);
  vec3 g = k.xyy * vfDensity(p + k.xyy * e, vmin, vmax, t, adv, iso, corePos, cavityR, stage)
    + k.yyx * vfDensity(p + k.yyx * e, vmin, vmax, t, adv, iso, corePos, cavityR, stage)
    + k.yxy * vfDensity(p + k.yxy * e, vmin, vmax, t, adv, iso, corePos, cavityR, stage)
    + k.xxx * vfDensity(p + k.xxx * e, vmin, vmax, t, adv, iso, corePos, cavityR, stage);
  float len = length(g);
  return len > 1e-4 ? -g / len : vec3(0.0, 1.0, 0.0);
}
`;

const GLSL_FRAGMENT_SURFACE = `
vec3 vfVmin = u_ext[0].xyz;
vec3 vfVmax = u_ext[1].xyz;
float vfT = u_ext[1].w;
vec3 vfCamW = u_ext[2].xyz;
int vfMaxSteps = int(clamp(u_ext[2].w, 20.0, 56.0));
vec3 vfCoreW = u_ext[3].xyz;
float vfCavityR = u_ext[3].w;
vec2 vfAdv = u_ext[4].xy;
float vfSwirl = u_ext[4].z;
float vfStage = u_ext[4].w;
float vfCast = u_ext[5].x;
float vfChan = u_ext[5].y;
float vfHitFlash = u_ext[5].z;
float vfStealth = u_ext[5].w;
float vfStasis = u_ext[6].x;
float vfDiskGlow = u_ext[6].y;
float vfNebGain = u_ext[6].z;
float vfIso = u_ext[6].w;
vec3 vfSpinAxis = normalize(u_ext[7].xyz + vec3(1e-5));
float vfFlowE = u_ext[7].w;

vec3 vfRayW = extWorldPos - vfCamW;
float vfBackDistW = length(vfRayW);
vec3 vfRd = vfRayW / max(vfBackDistW, 1e-4);
vec3 vfRo = vfCamW;

vec3 vfInvRd = 1.0 / (vfRd + sign(vfRd + 1e-7) * 1e-5);
vec3 vfT0 = (vfVmin - vfRo) * vfInvRd;
vec3 vfT1 = (vfVmax - vfRo) * vfInvRd;
vec3 vfTMin = min(vfT0, vfT1);
vec3 vfTMax = max(vfT0, vfT1);
float vfEnter = max(max(vfTMin.x, vfTMin.y), max(vfTMin.z, 0.0));
float vfExit = min(min(vfTMax.x, vfTMax.y), vfTMax.z);
float vfSceneT = extSceneDepth < 99990.0 ? vfBackDistW * (extSceneDepth / max(extFragDepth, 1e-4)) : 1000.0;
vfExit = min(vfExit, vfSceneT);

float vfHit = 0.0;
float vfHitT = vfExit;
if (vfExit > vfEnter + 0.01) {
  float vfSpan = vfExit - vfEnter;
  float vfDt = clamp(vfSpan / float(vfMaxSteps), 0.032, 0.095);
  float vfPrevT = vfEnter;
  float vfTcur = vfEnter + vfDt;
  for (int i = 0; i < 56; i++) {
    if (i >= vfMaxSteps || vfTcur > vfExit) break;
    float vfD = vfDensity(vfRo + vfRd * vfTcur, vfVmin, vfVmax, vfT, vfAdv, vfIso, vfCoreW, vfCavityR, vfStage);
    if (vfD >= 0.0) {
      float vfLo = vfPrevT;
      float vfHi = vfTcur;
      for (int b = 0; b < 4; b++) {
        float vfMid = (vfLo + vfHi) * 0.5;
        if (vfDensity(vfRo + vfRd * vfMid, vfVmin, vfVmax, vfT, vfAdv, vfIso, vfCoreW, vfCavityR, vfStage) >= 0.0) vfHi = vfMid;
        else vfLo = vfMid;
      }
      vfHitT = vfHi;
      vfHit = 1.0;
      break;
    }
    vfPrevT = vfTcur;
    vfTcur += vfDt * (vfD < -0.22 ? 1.18 : 0.86);
  }
}

vec3 vfFluidW = vec3(0.0);
vec3 vfFluidN = vec3(0.0, 1.0, 0.0);
vec3 vfFluidEm = vec3(0.0);
float vfFluidRough = 0.06;
float vfFluidTrans = 0.04;
float vfFluidThick = 0.35;
float vfFluidAlpha = 0.0;
if (vfHit > 0.5) {
  vfFluidW = vfRo + vfRd * vfHitT;
  vfFluidN = vfCalcNormal(vfFluidW, vfVmin, vfVmax, vfT, vfAdv, vfIso, vfCoreW, vfCavityR, vfStage);
  vec4 vfSurfVox = vfSample3D(vfFluidW, vfVmin, vfVmax);
  vec2 vfSurfVel = (vfSurfVox.gb - vec2(0.5)) * 7.0;
  float vfNdv = clamp(dot(vfFluidN, -vfRd), 0.0, 1.0);
  float vfFres = pow(max(1.0 - vfNdv, 0.0), 4.0);
  vec3 vfRefDir = normalize(mix(vfRd, -vfFluidN, 0.24));
  float vfOptDepth = 0.0;
  vec3 vfNebAcc = vec3(0.0);
  vec3 vfCoreScatter = vec3(0.0);
  float vfStepLen = 0.2;
  for (int s = 1; s <= 5; s++) {
    vec3 vfIp = vfFluidW + vfRefDir * (float(s) * vfStepLen);
    vec4 vfIv = vfSample3D(vfIp, vfVmin, vfVmax);
    float vfId = max(0.0, vfIv.r);
    if (vfId > 0.02) {
      vfOptDepth += vfId * vfStepLen;
      vec2 vfIVel = (vfIv.gb - vec2(0.5)) * 7.0;
      float vfSw = vfDetailNoise((vfIp - vfCoreW) * 1.45 + vec3(vfIVel.x * 0.22, vfIVel.y * 0.22, 0.0), vfT + vfSwirl * 0.2, vfAdv);
      float vfVein = pow(smoothstep(0.14, 0.82, abs(vfSw)), 2.4);
      float vfTrans = exp(-vfOptDepth * 1.85);
      vfNebAcc += vec3(0.30, 0.035, 1.02) * (vfVein * vfId * 0.23 * vfTrans);
      vfNebAcc += vec3(0.10, 0.34, 1.32) * (pow(max(vfIv.a, 0.0), 2.4) * vfVein * vfId * 0.17 * vfTrans);
      vec3 vfSp = (vfIp - vfCoreW) * 9.5 - vec3(vfIVel.x, vfIVel.y, vfT * 0.25) * 0.35;
      float vfSh = vfHash3(floor(vfSp));
      if (vfSh > 0.94) {
        vec3 vfSf = fract(vfSp) - vec3(0.5);
        float vfSpark = exp(-dot(vfSf, vfSf) * 28.0) * ((vfSh - 0.94) / 0.06);
        vfNebAcc += vec3(0.75, 0.72, 1.55) * (vfSpark * vfId * 0.38 * vfTrans);
      }
      if (vfStage >= 1.5) {
        float vfDc = length(vfIp - vfCoreW);
        float vfAtt = exp(-max(vfDc - 0.38, 0.0) * 3.8) / (0.18 + vfDc * vfDc * 3.2);
        vfCoreScatter += vec3(0.68, 0.14, 0.82) * (vfAtt * vfId * 0.055 * vfTrans * vfDiskGlow);
      }
    }
  }
  float vfThinSheet = clamp((1.0 - smoothstep(0.02, 0.17, vfOptDepth)) * pow(max(1.0 - vfNdv, 0.0), 1.55) * (0.25 + 0.75 * clamp(vfSurfVox.a, 0.0, 1.0)), 0.0, 1.0);
  float vfHelixStreak = pow(smoothstep(0.56, 0.94, abs(vfDetailNoise((vfFluidW - vfCoreW) * 1.28 + vec3(vfSurfVel.x * 0.12, vfSurfVel.y * 0.12, 0.0), vfT, vfAdv))), 3.0);
  vec3 vfCrestCol = mix(vec3(0.34, 0.05, 1.22), vec3(0.14, 0.36, 1.68), smoothstep(0.35, 0.92, vfFres + vfSurfVox.a * 0.25));
  vec3 vfRimCol = mix(vec3(0.22, 0.06, 1.15), vec3(0.18, 0.56, 1.75), smoothstep(0.45, 0.94, vfFres));
  float vfMotionGlow = 0.92 + clamp(vfFlowE * 0.24, 0.0, 0.55);
  vfFluidEm = vfNebAcc * min(vfNebGain, 1.38) * vfMotionGlow
    + vfCoreScatter * (1.0 + vfChan * 0.75)
    + vfRimCol * (vfFres * 1.12 + vfHelixStreak * vfFres * 0.85) * (0.95 + vfCast * 0.35 + vfChan * 0.65)
    + vfCrestCol * (vfThinSheet * 0.92 + vfHelixStreak * (0.11 + 0.54 * vfFres)) * (0.92 + vfCast * 0.30 + vfChan * 0.55);
  if (vfStage < 1.5) {
    vfFluidEm = vfRimCol * (vfFres * 0.98 + vfHelixStreak * vfFres * 0.72 + vfHelixStreak * 0.05)
      + vfNebAcc * 0.95
      + vec3(0.22, 0.04, 0.72) * (vfOptDepth * 0.10);
  }
  vfFluidEm = mix(vfFluidEm, vfFluidEm * 1.45 + vec3(0.32, 0.22, 0.76), vfHitFlash * 0.6);
  vfFluidEm = mix(vfFluidEm, vec3(0.92, 0.7, 0.26) * (0.35 + 0.85 * vfFres), vfStasis * 0.72);
  vfFluidRough = clamp(0.04 + (1.0 - vfHelixStreak) * 0.045, 0.04, 0.085);
  vfFluidTrans = 0.0;
  vfFluidThick = clamp(0.28 + vfOptDepth * 1.5, 0.18, 1.8);
  vfFluidAlpha = clamp(smoothstep(0.0, 0.048, vfOptDepth) * 0.996 + vfFres * 0.06, 0.0, 1.0) * (1.0 - vfStealth * 0.52);
}

// Phase 5: Screen-Space Schwarzschild Gravitational Lensing + Geodesic Far-Disk Arches
float vfHorizonR = max(vfCavityR, 0.14);
float vfLensR = vfHorizonR * 5.8;
float vfCoreT = dot(vfCoreW - vfRo, vfRd);
vec3 vfClosestPt = vfRo + vfRd * max(vfCoreT, 0.0);
vec3 vfClosest = vfClosestPt - vfCoreW;
float vfImpact = length(vfClosest);
float vfB = vfImpact / vfLensR;
float vfBCrit = (vfHorizonR * 1.06) / vfLensR;
bool vfLensVisible = vfStage >= 1.5 && vfCoreT > 0.1 && (vfCoreT - vfHorizonR * 1.25) < vfSceneT && vfB < 1.0;

if (vfLensVisible && vfB <= vfBCrit) {
  extWorldPos = vfCoreW - vfRd * vfHorizonR;
  extNormal = vfRd;
  extAlbedo = vec3(0.0);
  extEmissive = vec3(0.0);
  extRoughness = 1.0;
  extMetallic = 0.0;
  extTransmission = 0.0;
  extThickness = 0.0;
  extAlpha = 1.0;
} else if (vfLensVisible) {
  vec3 vfRadW = vfClosest / max(vfImpact, 1e-4);
  vec3 vfTanW = normalize(cross(vfSpinAxis, vfRadW) + vec3(1e-5));
  float vfLensFade = smoothstep(1.0, 0.22, vfB);
  float vfDeflect = clamp((0.2 / (vfB * vfB + 0.032)) * vfLensFade * vfLensFade, 0.0, 1.65);

  // Camera-angle adaptive geodesic far-side accretion disk arch (strictly along physical spinAxis)
  float vfEdgeFactor = 1.0 - abs(dot(vfRd, vfSpinAxis));
  vec3 vfBentRd = normalize(vfRd - vfRadW * ((vfBCrit * 1.45) / max(vfB, vfBCrit * 0.92)));
  float vfDen = dot(vfBentRd, vfSpinAxis);
  vec3 vfArchCol = vec3(0.0);
  float vfArchAlpha = 0.0;
  if (abs(vfDen) > 0.015 && vfEdgeFactor > 0.1) {
    float vfS = dot(vfCoreW - vfClosestPt, vfSpinAxis) / vfDen;
    if (vfS > 0.0) {
      vec3 vfHitRel = (vfClosestPt + vfBentRd * vfS) - vfCoreW;
      float vfFarR = length(vfHitRel);
      if (vfFarR >= vfHorizonR * 1.35 && vfFarR <= vfHorizonR * 4.5) {
        float vfFu = (vfFarR - vfHorizonR * 1.35) / (vfHorizonR * 3.15);
        float vfArchProf = smoothstep(0.0, 0.14, vfFu) * pow(1.0 - vfFu, 1.85);
        float vfAz = atan(vfHitRel.z, vfHitRel.x) - vfSwirl * 0.72 + log(0.25 + vfFu) * 3.8;
        float vfBands = 0.80 + 0.20 * sin(vfAz * 2.0 + vfFu * 6.5 - vfT * 2.0);
        vec3 vfDTang = normalize(cross(vfSpinAxis, vfHitRel) + vec3(1e-5));
        float vfDop = 0.62 + 0.72 * clamp(dot(vfDTang, -vfRd), -1.0, 1.0);
        vec3 vfTone = mix(vec3(0.68, 0.24, 1.18), vec3(2.35, 1.52, 1.85), (1.0 - vfFu) * (0.45 + 0.55 * vfBands));
        float vfFadeEdge = smoothstep(0.1, 0.45, vfEdgeFactor) * vfLensFade;
        vfArchAlpha = clamp(vfArchProf * vfBands * vfFadeEdge * 0.78, 0.0, 0.90);
        vfArchCol = vfTone * (vfArchAlpha * vfDop * vfDiskGlow * (0.95 + vfChan * 0.55));
      }
    }
  }

  // Razor-thin geodesic photon ring hugging b_crit with warm rose-ivory-lavender Doppler tint
  float vfPrD = (vfB - vfBCrit * 1.04) / max(vfBCrit * 0.105, 0.007);
  float vfPr = exp(-vfPrD * vfPrD);
  float vfPrDop = 0.5 + 0.82 * clamp(dot(vfTanW, -vfRd), -1.0, 1.0);
  vec3 vfPrCol = mix(vec3(1.05, 0.42, 1.25), vec3(2.45, 1.85, 2.08), clamp(vfPrDop * 0.7, 0.0, 1.0))
    * (vfPr * vfPrDop * vfDiskGlow * (0.9 + vfChan * 0.6));

  vec3 vfLensEm = vfArchCol + vfPrCol;
  float vfLensAlpha = clamp(max(vfLensFade * 0.96, max(vfArchAlpha, vfPr * 0.95)), 0.0, 1.0);
  if (vfHit > 0.5) {
    float vfEyeClear = vfHitT < vfCoreT ? smoothstep(vfBCrit * 1.02, 0.27, vfB) : smoothstep(vfBCrit * 1.06, 0.23, vfB);
    float vfEffFluidA = vfFluidAlpha * vfEyeClear;
    float vfMixF = smoothstep(0.08, 0.52, vfEffFluidA);
    extWorldPos = mix(vfClosestPt, vfFluidW, vfMixF);
    extNormal = normalize(mix(normalize(-vfRd * 0.32 + vfRadW * 0.92 + vfTanW * 0.14), vfFluidN, vfMixF));
    extAlbedo = mix(vec3(0.0), vec3(0.002, 0.0008, 0.007), vfMixF);
    extEmissive = vfLensEm * (1.0 - vfMixF * 0.78) + vfFluidEm * vfEyeClear;
    extRoughness = mix(0.0, vfFluidRough, vfMixF);
    extMetallic = 0.25 * vfMixF;
    extTransmission = mix(0.96, 0.0, vfMixF);
    extThickness = mix(vfDeflect, vfFluidThick, vfMixF);
    extAlpha = clamp(max(vfLensAlpha, vfEffFluidA), 0.0, 1.0);
  } else {
    extWorldPos = vfClosestPt;
    extNormal = normalize(-vfRd * 0.32 + vfRadW * 0.92 + vfTanW * 0.14);
    extAlbedo = vec3(0.0);
    extEmissive = vfLensEm;
    extRoughness = 0.0;
    extMetallic = 0.0;
    extTransmission = 0.96;
    extThickness = vfDeflect;
    extAlpha = vfLensAlpha;
  }
} else if (vfHit > 0.5) {
  extWorldPos = vfFluidW;
  extNormal = vfFluidN;
  extAlbedo = vec3(0.002, 0.0008, 0.007);
  extEmissive = vfFluidEm;
  extRoughness = vfFluidRough;
  extMetallic = 0.25;
  extTransmission = 0.0;
  extThickness = vfFluidThick;
  extAlpha = vfFluidAlpha;
} else {
  extAlpha = 0.0;
}
`;

const WGSL_FRAGMENT_HEADER = `
fn vfSampleSlice(uvw: vec3f, sliceIdx: f32) -> vec4f {
  let cols = 6.0;
  let rows = 6.0;
  let z = clamp(sliceIdx, 0.0, 35.0);
  let tx = z - floor(z / cols) * cols;
  let ty = floor(z / cols);
  let halfTex = vec2f(0.5 / 216.0, 0.5 / 288.0);
  let uvMin = vec2f(tx / cols, ty / rows) + halfTex;
  let uvMax = vec2f((tx + 1.0) / cols, (ty + 1.0) / rows) - halfTex;
  let localUv = clamp(uvw.xy, vec2f(0.0), vec2f(1.0));
  let atlasUv = mix(uvMin, uvMax, localUv);
  return textureSampleLevel(baseMap, baseSampler, atlasUv, 0.0);
}

fn vfSample3D(p: vec3f, vmin: vec3f, vmax: vec3f) -> vec4f {
  let uvw = (p - vmin) / max(vmax - vmin, vec3f(0.01));
  if (uvw.x <= 0.0 || uvw.x >= 1.0 || uvw.y <= 0.0 || uvw.y >= 1.0 || uvw.z <= 0.0 || uvw.z >= 1.0) {
    return vec4f(0.0, 0.5, 0.5, 0.0);
  }
  let zf = uvw.z * 35.0;
  let z0 = floor(zf);
  let z1 = min(35.0, z0 + 1.0);
  let fz = zf - z0;
  return mix(vfSampleSlice(uvw, z0), vfSampleSlice(uvw, z1), fz);
}

fn vfGyroid(p: vec3f) -> f32 {
  return dot(sin(p), cos(p.yzx));
}

fn vfHash3(p: vec3f) -> f32 {
  var q = fract(p * 0.1031);
  q = q + dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

fn vfDetailNoise(p: vec3f, t: f32, adv: vec2f) -> f32 {
  let ang = p.y * 1.95 - t * 0.36;
  let ca = cos(ang);
  let sa = sin(ang);
  let sp = vec3f(p.x * ca - p.z * sa, p.y * 0.72, p.x * sa + p.z * ca);
  let drift = vec3f(adv.x * 1.05, adv.y * 1.35 - t * 0.44, t * 0.24);
  let p1 = sp * 3.2 + drift;
  let g1 = vfGyroid(p1) * 0.64;
  let p2 = sp * 6.6 - drift * 1.28 + vec3f(g1 * 0.82, -g1 * 0.52, g1 * 0.48);
  let g2 = vfGyroid(p2) * 0.36;
  return (g1 + g2) * 0.55;
}

fn vfDensity(p: vec3f, vmin: vec3f, vmax: vec3f, t: f32, adv: vec2f, iso: f32, corePos: vec3f, cavityR: f32, stage: f32) -> f32 {
  let dMin = p - vmin;
  let dMax = vmax - p;
  let minEdgeDist = min(min(min(dMin.x, dMin.y), dMin.z), min(min(dMax.x, dMax.y), dMax.z));
  let edgeFade = smoothstep(0.0, 0.14, minEdgeDist);
  if (edgeFade <= 0.001) { return -0.35; }

  let vox = vfSample3D(p, vmin, vmax);
  let phi = vox.r * edgeFade;
  if (phi <= 0.008) { return -0.35; }
  let energy = vox.a;
  let relP = p - corePos;
  let ripple = vfDetailNoise(relP + vec3f(vox.g - 0.5, vox.b - 0.5, 0.0) * 0.35, t, adv) * (0.052 + 0.042 * clamp(energy, 0.0, 1.0));
  var val = phi + ripple * edgeFade - iso;
  if (stage >= 1.5 && cavityR > 0.01) {
    let dc = length(relP);
    let vfCarveR = max(cavityR * 1.38, 0.22);
    let carve = smoothstep(vfCarveR, vfCarveR + 0.08, dc);
    val = mix(-0.28, val, carve);
  }
  return val;
}

fn vfCalcNormal(p: vec3f, vmin: vec3f, vmax: vec3f, t: f32, adv: vec2f, iso: f32, corePos: vec3f, cavityR: f32, stage: f32) -> vec3f {
  let e = 0.052;
  let k = vec2f(1.0, -1.0);
  let g = k.xyy * vfDensity(p + k.xyy * e, vmin, vmax, t, adv, iso, corePos, cavityR, stage)
    + k.yyx * vfDensity(p + k.yyx * e, vmin, vmax, t, adv, iso, corePos, cavityR, stage)
    + k.yxy * vfDensity(p + k.yxy * e, vmin, vmax, t, adv, iso, corePos, cavityR, stage)
    + k.xxx * vfDensity(p + k.xxx * e, vmin, vmax, t, adv, iso, corePos, cavityR, stage);
  let len = length(g);
  return select(vec3f(0.0, 1.0, 0.0), -g / len, len > 1e-4);
}
`;

const WGSL_FRAGMENT_SURFACE = `
let vfVmin = u_ext[0].xyz;
let vfVmax = u_ext[1].xyz;
let vfT = u_ext[1].w;
let vfCamW = u_ext[2].xyz;
let vfMaxSteps = i32(clamp(u_ext[2].w, 20.0, 56.0));
let vfCoreW = u_ext[3].xyz;
let vfCavityR = u_ext[3].w;
let vfAdv = u_ext[4].xy;
let vfSwirl = u_ext[4].z;
let vfStage = u_ext[4].w;
let vfCast = u_ext[5].x;
let vfChan = u_ext[5].y;
let vfHitFlash = u_ext[5].z;
let vfStealth = u_ext[5].w;
let vfStasis = u_ext[6].x;
let vfDiskGlow = u_ext[6].y;
let vfNebGain = u_ext[6].z;
let vfIso = u_ext[6].w;
let vfSpinAxis = normalize(u_ext[7].xyz + vec3f(1e-5));
let vfFlowE = u_ext[7].w;

let vfRayW = extWorldPos - vfCamW;
let vfBackDistW = length(vfRayW);
let vfRd = vfRayW / max(vfBackDistW, 1e-4);
let vfRo = vfCamW;

let vfSign = select(vec3f(-1.0), vec3f(1.0), vfRd >= vec3f(0.0));
let vfInvRd = 1.0 / (vfRd + vfSign * 1e-5);
let vfT0 = (vfVmin - vfRo) * vfInvRd;
let vfT1 = (vfVmax - vfRo) * vfInvRd;
let vfTMin = min(vfT0, vfT1);
let vfTMax = max(vfT0, vfT1);
let vfEnter = max(max(vfTMin.x, vfTMin.y), max(vfTMin.z, 0.0));
var vfExit = min(min(vfTMax.x, vfTMax.y), vfTMax.z);
let vfSceneT = select(1000.0, vfBackDistW * (extSceneDepth / max(extFragDepth, 1e-4)), extSceneDepth < 99990.0);
vfExit = min(vfExit, vfSceneT);

var vfHit: f32 = 0.0;
var vfHitT: f32 = vfExit;
if (vfExit > vfEnter + 0.01) {
  let vfSpan = vfExit - vfEnter;
  let vfDt = clamp(vfSpan / f32(vfMaxSteps), 0.032, 0.095);
  var vfPrevT = vfEnter;
  var vfTcur = vfEnter + vfDt;
  for (var i: i32 = 0; i < 56; i = i + 1) {
    if (i >= vfMaxSteps || vfTcur > vfExit) { break; }
    let vfD = vfDensity(vfRo + vfRd * vfTcur, vfVmin, vfVmax, vfT, vfAdv, vfIso, vfCoreW, vfCavityR, vfStage);
    if (vfD >= 0.0) {
      var vfLo = vfPrevT;
      var vfHi = vfTcur;
      for (var b: i32 = 0; b < 4; b = b + 1) {
        let vfMid = (vfLo + vfHi) * 0.5;
        if (vfDensity(vfRo + vfRd * vfMid, vfVmin, vfVmax, vfT, vfAdv, vfIso, vfCoreW, vfCavityR, vfStage) >= 0.0) {
          vfHi = vfMid;
        } else {
          vfLo = vfMid;
        }
      }
      vfHitT = vfHi;
      vfHit = 1.0;
      break;
    }
    vfPrevT = vfTcur;
    vfTcur = vfTcur + vfDt * select(0.86, 1.18, vfD < -0.22);
  }
}

var vfFluidW = vec3f(0.0);
var vfFluidN = vec3f(0.0, 1.0, 0.0);
var vfFluidEm = vec3f(0.0);
var vfFluidRough: f32 = 0.06;
var vfFluidTrans: f32 = 0.04;
var vfFluidThick: f32 = 0.35;
var vfFluidAlpha: f32 = 0.0;
if (vfHit > 0.5) {
  vfFluidW = vfRo + vfRd * vfHitT;
  vfFluidN = vfCalcNormal(vfFluidW, vfVmin, vfVmax, vfT, vfAdv, vfIso, vfCoreW, vfCavityR, vfStage);
  let vfSurfVox = vfSample3D(vfFluidW, vfVmin, vfVmax);
  let vfSurfVel = (vfSurfVox.gb - vec2f(0.5)) * 7.0;
  let vfNdv = clamp(dot(vfFluidN, -vfRd), 0.0, 1.0);
  let vfFres = pow(max(1.0 - vfNdv, 0.0), 4.0);
  let vfRefDir = normalize(mix(vfRd, -vfFluidN, 0.24));
  var vfOptDepth: f32 = 0.0;
  var vfNebAcc = vec3f(0.0);
  var vfCoreScatter = vec3f(0.0);
  let vfStepLen = 0.2;
  for (var s: i32 = 1; s <= 5; s = s + 1) {
    let vfIp = vfFluidW + vfRefDir * (f32(s) * vfStepLen);
    let vfIv = vfSample3D(vfIp, vfVmin, vfVmax);
    let vfId = max(0.0, vfIv.r);
    if (vfId > 0.02) {
      vfOptDepth = vfOptDepth + vfId * vfStepLen;
      let vfIVel = (vfIv.gb - vec2f(0.5)) * 7.0;
      let vfSw = vfDetailNoise((vfIp - vfCoreW) * 1.45 + vec3f(vfIVel.x * 0.22, vfIVel.y * 0.22, 0.0), vfT + vfSwirl * 0.2, vfAdv);
      let vfVein = pow(smoothstep(0.14, 0.82, abs(vfSw)), 2.4);
      let vfTrans = exp(-vfOptDepth * 1.85);
      vfNebAcc = vfNebAcc + vec3f(0.30, 0.035, 1.02) * (vfVein * vfId * 0.23 * vfTrans);
      vfNebAcc = vfNebAcc + vec3f(0.10, 0.34, 1.32) * (pow(max(vfIv.a, 0.0), 2.4) * vfVein * vfId * 0.17 * vfTrans);
      let vfSp = (vfIp - vfCoreW) * 9.5 - vec3f(vfIVel.x, vfIVel.y, vfT * 0.25) * 0.35;
      let vfSh = vfHash3(floor(vfSp));
      if (vfSh > 0.94) {
        let vfSf = fract(vfSp) - vec3f(0.5);
        let vfSpark = exp(-dot(vfSf, vfSf) * 28.0) * ((vfSh - 0.94) / 0.06);
        vfNebAcc = vfNebAcc + vec3f(0.75, 0.72, 1.55) * (vfSpark * vfId * 0.38 * vfTrans);
      }
      if (vfStage >= 1.5) {
        let vfDc = length(vfIp - vfCoreW);
        let vfAtt = exp(-max(vfDc - 0.38, 0.0) * 3.8) / (0.18 + vfDc * vfDc * 3.2);
        vfCoreScatter = vfCoreScatter + vec3f(0.68, 0.14, 0.82) * (vfAtt * vfId * 0.055 * vfTrans * vfDiskGlow);
      }
    }
  }
  let vfThinSheet = clamp((1.0 - smoothstep(0.02, 0.17, vfOptDepth)) * pow(max(1.0 - vfNdv, 0.0), 1.55) * (0.25 + 0.75 * clamp(vfSurfVox.a, 0.0, 1.0)), 0.0, 1.0);
  let vfHelixStreak = pow(smoothstep(0.56, 0.94, abs(vfDetailNoise((vfFluidW - vfCoreW) * 1.28 + vec3f(vfSurfVel.x * 0.12, vfSurfVel.y * 0.12, 0.0), vfT, vfAdv))), 3.0);
  let vfCrestCol = mix(vec3f(0.34, 0.05, 1.22), vec3f(0.14, 0.36, 1.68), smoothstep(0.35, 0.92, vfFres + vfSurfVox.a * 0.25));
  let vfRimCol = mix(vec3f(0.22, 0.06, 1.15), vec3f(0.18, 0.56, 1.75), smoothstep(0.45, 0.94, vfFres));
  let vfMotionGlow = 0.92 + clamp(vfFlowE * 0.24, 0.0, 0.55);
  vfFluidEm = vfNebAcc * min(vfNebGain, 1.38) * vfMotionGlow
    + vfCoreScatter * (1.0 + vfChan * 0.75)
    + vfRimCol * (vfFres * 1.12 + vfHelixStreak * vfFres * 0.85) * (0.95 + vfCast * 0.35 + vfChan * 0.65)
    + vfCrestCol * (vfThinSheet * 0.92 + vfHelixStreak * (0.11 + 0.54 * vfFres)) * (0.92 + vfCast * 0.30 + vfChan * 0.55);
  if (vfStage < 1.5) {
    vfFluidEm = vfRimCol * (vfFres * 0.98 + vfHelixStreak * vfFres * 0.72 + vfHelixStreak * 0.05)
      + vfNebAcc * 0.95
      + vec3f(0.22, 0.04, 0.72) * (vfOptDepth * 0.10);
  }
  vfFluidEm = mix(vfFluidEm, vfFluidEm * 1.45 + vec3f(0.32, 0.22, 0.76), vfHitFlash * 0.6);
  vfFluidEm = mix(vfFluidEm, vec3f(0.92, 0.7, 0.26) * (0.35 + 0.85 * vfFres), vfStasis * 0.72);
  vfFluidRough = clamp(0.04 + (1.0 - vfHelixStreak) * 0.045, 0.04, 0.085);
  vfFluidTrans = 0.0;
  vfFluidThick = clamp(0.28 + vfOptDepth * 1.5, 0.18, 1.8);
  vfFluidAlpha = clamp(smoothstep(0.0, 0.048, vfOptDepth) * 0.996 + vfFres * 0.06, 0.0, 1.0) * (1.0 - vfStealth * 0.52);
}

let vfHorizonR = max(vfCavityR, 0.14);
let vfLensR = vfHorizonR * 5.8;
let vfCoreT = dot(vfCoreW - vfRo, vfRd);
let vfClosestPt = vfRo + vfRd * max(vfCoreT, 0.0);
let vfClosest = vfClosestPt - vfCoreW;
let vfImpact = length(vfClosest);
let vfB = vfImpact / vfLensR;
let vfBCrit = (vfHorizonR * 1.06) / vfLensR;
let vfLensVisible = vfStage >= 1.5 && vfCoreT > 0.1 && (vfCoreT - vfHorizonR * 1.25) < vfSceneT && vfB < 1.0;

if (vfLensVisible && vfB <= vfBCrit) {
  extWorldPos = vfCoreW - vfRd * vfHorizonR;
  extNormal = vfRd;
  extAlbedo = vec3f(0.0);
  extEmissive = vec3f(0.0);
  extRoughness = 1.0;
  extMetallic = 0.0;
  extTransmission = 0.0;
  extThickness = 0.0;
  extAlpha = 1.0;
} else if (vfLensVisible) {
  let vfRadW = vfClosest / max(vfImpact, 1e-4);
  let vfTanW = normalize(cross(vfSpinAxis, vfRadW) + vec3f(1e-5));
  let vfLensFade = smoothstep(1.0, 0.22, vfB);
  let vfDeflect = clamp((0.2 / (vfB * vfB + 0.032)) * vfLensFade * vfLensFade, 0.0, 1.65);

  let vfEdgeFactor = 1.0 - abs(dot(vfRd, vfSpinAxis));
  let vfBentRd = normalize(vfRd - vfRadW * ((vfBCrit * 1.45) / max(vfB, vfBCrit * 0.92)));
  let vfDen = dot(vfBentRd, vfSpinAxis);
  var vfArchCol = vec3f(0.0);
  var vfArchAlpha: f32 = 0.0;
  if (abs(vfDen) > 0.015 && vfEdgeFactor > 0.1) {
    let vfS = dot(vfCoreW - vfClosestPt, vfSpinAxis) / vfDen;
    if (vfS > 0.0) {
      let vfHitRel = (vfClosestPt + vfBentRd * vfS) - vfCoreW;
      let vfFarR = length(vfHitRel);
      if (vfFarR >= vfHorizonR * 1.35 && vfFarR <= vfHorizonR * 4.5) {
        let vfFu = (vfFarR - vfHorizonR * 1.35) / (vfHorizonR * 3.15);
        let vfArchProf = smoothstep(0.0, 0.14, vfFu) * pow(1.0 - vfFu, 1.85);
        let vfAz = atan2(vfHitRel.z, vfHitRel.x) - vfSwirl * 0.72 + log(0.25 + vfFu) * 3.8;
        let vfBands = 0.80 + 0.20 * sin(vfAz * 2.0 + vfFu * 6.5 - vfT * 2.0);
        let vfDTang = normalize(cross(vfSpinAxis, vfHitRel) + vec3f(1e-5));
        let vfDop = 0.62 + 0.72 * clamp(dot(vfDTang, -vfRd), -1.0, 1.0);
        let vfTone = mix(vec3f(0.68, 0.24, 1.18), vec3f(2.35, 1.52, 1.85), (1.0 - vfFu) * (0.45 + 0.55 * vfBands));
        let vfFadeEdge = smoothstep(0.1, 0.45, vfEdgeFactor) * vfLensFade;
        vfArchAlpha = clamp(vfArchProf * vfBands * vfFadeEdge * 0.78, 0.0, 0.90);
        vfArchCol = vfTone * (vfArchAlpha * vfDop * vfDiskGlow * (0.95 + vfChan * 0.55));
      }
    }
  }

  let vfPrD = (vfB - vfBCrit * 1.04) / max(vfBCrit * 0.105, 0.007);
  let vfPr = exp(-vfPrD * vfPrD);
  let vfPrDop = 0.5 + 0.82 * clamp(dot(vfTanW, -vfRd), -1.0, 1.0);
  let vfPrCol = mix(vec3f(1.05, 0.42, 1.25), vec3f(2.45, 1.85, 2.08), clamp(vfPrDop * 0.7, 0.0, 1.0))
    * (vfPr * vfPrDop * vfDiskGlow * (0.9 + vfChan * 0.6));

  let vfLensEm = vfArchCol + vfPrCol;
  let vfLensAlpha = clamp(max(vfLensFade * 0.96, max(vfArchAlpha, vfPr * 0.95)), 0.0, 1.0);
  if (vfHit > 0.5) {
    let vfEyeClear = select(smoothstep(vfBCrit * 1.06, 0.23, vfB), smoothstep(vfBCrit * 1.02, 0.27, vfB), vfHitT < vfCoreT);
    let vfEffFluidA = vfFluidAlpha * vfEyeClear;
    let vfMixF = smoothstep(0.08, 0.52, vfEffFluidA);
    extWorldPos = mix(vfClosestPt, vfFluidW, vfMixF);
    extNormal = normalize(mix(normalize(-vfRd * 0.32 + vfRadW * 0.92 + vfTanW * 0.14), vfFluidN, vfMixF));
    extAlbedo = mix(vec3f(0.0), vec3f(0.002, 0.0008, 0.007), vfMixF);
    extEmissive = vfLensEm * (1.0 - vfMixF * 0.78) + vfFluidEm * vfEyeClear;
    extRoughness = mix(0.0, vfFluidRough, vfMixF);
    extMetallic = 0.25 * vfMixF;
    extTransmission = mix(0.96, 0.0, vfMixF);
    extThickness = mix(vfDeflect, vfFluidThick, vfMixF);
    extAlpha = clamp(max(vfLensAlpha, vfEffFluidA), 0.0, 1.0);
  } else {
    extWorldPos = vfClosestPt;
    extNormal = normalize(-vfRd * 0.32 + vfRadW * 0.92 + vfTanW * 0.14);
    extAlbedo = vec3f(0.0);
    extEmissive = vfLensEm;
    extRoughness = 0.0;
    extMetallic = 0.0;
    extTransmission = 0.96;
    extThickness = vfDeflect;
    extAlpha = vfLensAlpha;
  }
} else if (vfHit > 0.5) {
  extWorldPos = vfFluidW;
  extNormal = vfFluidN;
  extAlbedo = vec3f(0.002, 0.0008, 0.007);
  extEmissive = vfFluidEm;
  extRoughness = vfFluidRough;
  extMetallic = 0.25;
  extTransmission = 0.0;
  extThickness = vfFluidThick;
  extAlpha = vfFluidAlpha;
} else {
  extAlpha = 0.0;
}
`;

export function createVolumetricFluidShaderExtension(): MaterialShaderExtension {
  return createShaderExtension({
    id: 'sw.ls.v5.volumetric-fluid',
    affectsShadow: false,
    glsl: {
      fragmentHeader: GLSL_FRAGMENT_HEADER,
      fragmentSurface: GLSL_FRAGMENT_SURFACE,
    },
    wgsl: {
      fragmentHeader: WGSL_FRAGMENT_HEADER,
      fragmentSurface: WGSL_FRAGMENT_SURFACE,
    },
  });
}
