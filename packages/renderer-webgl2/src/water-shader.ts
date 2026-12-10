import {
  LINEAR_DEPTH_CHUNK,
  NORMAL_PERTURB_CHUNK,
  OCT_NORMAL_CHUNK,
  OUTPUT_ENCODING_CHUNK,
  WORLD_OVERLAY_CHUNK,
} from './shader-chunks';
import { WATER_NOISE_AND_CAUSTICS_CHUNK } from './water-chunks';

/**
 * GLSL ES 3.00 GPU Fluid & Ocean Fragment Shader (ADR-0017):
 * 3-scale Whiteout normal blending, screen-space refraction + RGB chromatic split,
 * 3D depth-reconstructed chromatic seabed caustics, RGB Beer-Lambert depth absorption,
 * Schlick Fresnel reflection + GGX sun glitter, underwater Snell's Window + TIR,
 * and dual-source crest/shoreline/interactive seafoam.
 */

export const WATER_FRAGMENT_SHADER = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;

in vec3 v_worldPos;
in vec3 v_worldNormal;
in vec2 v_uv;
in float v_crest;
in float v_shoreFactor;

uniform vec3 u_cameraPos;
uniform mat4 u_viewMatrix;
uniform mat4 u_invViewProjection;
uniform vec2 u_cameraNearFar;
uniform int u_isOrtho;

uniform vec3 u_sunDir;
uniform vec3 u_sunColor;
uniform float u_sunIntensity;
uniform vec3 u_skyZenith;
uniform vec3 u_skyHorizon;
uniform vec3 u_skyGround;
uniform vec3 u_ambientSky;
uniform vec3 u_ambientGround;
uniform float u_ambientIntensity;

uniform float u_waterTime;
uniform vec3 u_shallowColor;
uniform vec3 u_deepColor;
uniform vec3 u_absorptionRgb;
uniform float u_fresnelF0;
uniform float u_fresnelPower;
uniform float u_refractionStrength;
uniform float u_chromaticDispersion;

uniform float u_normalDetailScaleA;
uniform float u_normalDetailScaleB;
uniform float u_normalDetailStrength;
uniform vec2 u_normalScrollA;
uniform vec2 u_normalScrollB;
uniform int u_hasNormalMap;
uniform sampler2D u_normalMap;
uniform float u_normalScale;

uniform float u_causticsScale;
uniform float u_causticsIntensity;
uniform float u_causticsSpeed;
uniform float u_causticsDepthFade;

uniform vec3 u_foamColor;
uniform float u_foamCrestThreshold;
uniform float u_foamCrestIntensity;
uniform float u_foamShoreWidth;
uniform float u_foamShoreIntensity;
uniform float u_foamNoiseScale;

uniform int u_hasInteractionMap;
uniform sampler2D u_interactionMap;
uniform vec4 u_interactionBounds;

uniform int u_hasSceneColorCopy;
uniform sampler2D u_sceneColorCopy;
uniform int u_hasSceneDepthCopy;
uniform sampler2D u_sceneDepthCopy;
uniform vec2 u_viewportSize;

uniform int u_applyOutputEncoding;
uniform int u_toneMappingMode;
uniform float u_exposure;
uniform float u_gamma;
uniform float u_ssrIntensity;

layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outSurface;
${NORMAL_PERTURB_CHUNK}
${OCT_NORMAL_CHUNK}
${LINEAR_DEPTH_CHUNK}
${WATER_NOISE_AND_CAUSTICS_CHUNK}
${WORLD_OVERLAY_CHUNK}
${OUTPUT_ENCODING_CHUNK}

vec3 sampleSkyReflection(vec3 dir, vec3 sunDir) {
  float h = clamp(dir.y, -1.0, 1.0);
  vec3 skyCol = h >= 0.0
    ? mix(u_skyHorizon, u_skyZenith, pow(h, 0.58))
    : mix(u_skyHorizon * 0.72, u_skyGround, clamp(-h * 2.5, 0.0, 1.0));
  float sunCos = max(dot(normalize(dir), sunDir), 0.0);
  skyCol += u_sunColor * (pow(sunCos, 64.0) * 0.55 + pow(sunCos, 512.0) * 2.4) * u_sunIntensity * 0.35;
  return skyCol;
}

void main() {
  vec3 L = normalize(u_sunDir);
  vec3 V = normalize(u_cameraPos - v_worldPos);

  // 1. Multi-Scale Normal Blending: Gerstner macro + dual-scroll detail + optional normalMap + live ripple field
  vec3 N = normalize(v_worldNormal);
  vec3 detailN = evaluateDetailWaveNormal(
    v_worldPos.xz,
    u_waterTime,
    u_normalDetailScaleA,
    u_normalDetailScaleB,
    u_normalScrollA,
    u_normalScrollB,
    u_normalDetailStrength
  );
  N = blendNormalsWhiteout(N, detailN);

  if (u_hasNormalMap == 1) {
    vec2 uvA = v_worldPos.xz * (u_normalDetailScaleA * 0.35) + u_normalScrollA * u_waterTime * 0.25;
    vec3 mapN = texture(u_normalMap, uvA).xyz;
    N = perturbNormal(N, v_worldPos, uvA, mapN, u_normalScale * 0.5);
  }

  float splashFoam = 0.0;
  if (u_hasInteractionMap == 1) {
    vec2 iUv = (v_worldPos.xz - u_interactionBounds.xy) * u_interactionBounds.zw;
    if (iUv.x > 0.005 && iUv.x < 0.995 && iUv.y > 0.005 && iUv.y < 0.995) {
      vec4 inter = texture(u_interactionMap, iUv);
      vec2 rSlope = (inter.rg * 2.0 - 1.0) * 0.85;
      vec3 rippleN = normalize(vec3(rSlope.x, 1.0, rSlope.y));
      N = blendNormalsWhiteout(N, rippleN);
      splashFoam = inter.b;
    }
  }

  // 2. Underwater Underside View (!gl_FrontFacing): Snell's Window (48.6 deg) + Total Internal Reflection
  if (!gl_FrontFacing) {
    vec3 Nu = -N;
    float cosTheta = clamp(dot(Nu, V), 0.0, 1.0);
    // Critical angle for water (1.333) -> air (1.0): cos(48.6 deg) ~ 0.661
    float snellMask = smoothstep(0.54, 0.74, cosTheta);
    vec3 refractedAirDir = normalize(refract(-V, Nu, 1.333));
    if (length(refractedAirDir) < 0.01) refractedAirDir = normalize(vec3(V.x * 0.3, 1.0, V.z * 0.3));
    vec3 windowSky = sampleSkyReflection(vec3(refractedAirDir.x, abs(refractedAirDir.y), refractedAirDir.z), L);
    windowSky *= vec3(0.76, 0.96, 1.05);

    vec3 Runder = reflect(-V, Nu);
    float tirRipple = 0.65 + 0.35 * clamp(dot(Nu, vec3(0.0, -1.0, 0.0)), 0.0, 1.0);
    vec3 tirColor = mix(u_deepColor * 0.85, u_shallowColor * 0.55, tirRipple * clamp(1.0 - abs(Runder.y), 0.0, 1.0));
    vec3 underCol = mix(tirColor, windowSky, snellMask);
    // Subtle shimmering rim around Snell's window ring
    float ringEdge = exp(-pow((cosTheta - 0.64) * 14.0, 2.0)) * 0.45;
    underCol += u_shallowColor * ringEdge;

    if (u_applyOutputEncoding == 1) {
      underCol = applyToneMappingAndGamma(underCol, u_toneMappingMode, u_exposure, u_gamma);
    }
    outColor = vec4(underCol, 1.0);
    outSurface = vec4(0.5, 0.5, 1.0, 0.0);
    return;
  }

  // 3. Above-Water Shading
  float NdotV = clamp(dot(N, V), 0.0, 1.0);
  float NdotL = max(dot(N, L), 0.0);
  float fresnel = clamp(
    u_fresnelF0 + (1.0 - u_fresnelF0) * pow(1.0 - NdotV, max(u_fresnelPower, 1.0)),
    0.0,
    1.0
  );

  // Sky reflection + GGX sun glitter sparkle (feeds HDR Bloom)
  vec3 R = reflect(-V, N);
  vec3 reflectCol = sampleSkyReflection(R, L);
  vec3 H = normalize(V + L);
  float NdotH = max(dot(N, H), 0.0);
  float specTight = pow(NdotH, 320.0) * 3.4;
  float specBroad = pow(NdotH, 42.0) * 0.32;
  vec3 sunGlitter = u_sunColor * ((specTight + specBroad) * u_sunIntensity * (0.28 + 0.72 * fresnel));

  // Subsurface emerald wave-crest backlit scattering
  float backScatter = pow(clamp(dot(V, normalize(-L + N * 0.55)), 0.0, 1.0), 3.0);
  vec3 sssGlow = u_shallowColor * (backScatter * (0.25 + 0.95 * v_crest) * u_sunIntensity * 0.34);

  vec3 underwaterCol;
  float opticalDepth = 2.8;
  float shoreDepth = 2.8;
  if (u_hasSceneColorCopy == 1) {
    vec2 screenUV = gl_FragCoord.xy / max(u_viewportSize, vec2(1.0));
    float rawDepth = u_hasSceneDepthCopy == 1 ? texture(u_sceneDepthCopy, screenUV).r : 1.0;
    float bgLinear = u_hasSceneDepthCopy == 1
      ? linearizeSceneDepth(rawDepth, u_cameraNearFar, u_isOrtho)
      : 10.0;
    float fragLinear = linearizeSceneDepth(gl_FragCoord.z, u_cameraNearFar, u_isOrtho);
    float rawDeltaDepth = max(bgLinear - fragLinear, 0.0);

    float shoreDamp = smoothstep(0.02, 0.55, rawDeltaDepth);
    vec3 deltaN = N - vec3(0.0, 1.0, 0.0);
    vec3 deltaView = (u_viewMatrix * vec4(deltaN, 0.0)).xyz;
    vec2 refractOffset = -deltaView.xy * (0.095 * u_refractionStrength) * shoreDamp;
    vec2 uvG = clamp(screenUV + refractOffset, vec2(0.002), vec2(0.998));

    float sampleDepth = rawDepth;
    if (u_hasSceneDepthCopy == 1) {
      float refrDepth = texture(u_sceneDepthCopy, uvG).r;
      if (refrDepth < gl_FragCoord.z - 0.0005) {
        uvG = screenUV;
        refractOffset = vec2(0.0);
        sampleDepth = rawDepth;
      } else {
        sampleDepth = refrDepth;
      }
    }

    vec3 refractedScene;
    if (u_chromaticDispersion > 0.001) {
      vec2 disp = refractOffset * (u_chromaticDispersion * 0.45);
      vec2 uvR = clamp(uvG + disp, vec2(0.002), vec2(0.998));
      vec2 uvB = clamp(uvG - disp, vec2(0.002), vec2(0.998));
      if (u_hasSceneDepthCopy == 1) {
        if (texture(u_sceneDepthCopy, uvR).r < gl_FragCoord.z - 0.0005) uvR = uvG;
        if (texture(u_sceneDepthCopy, uvB).r < gl_FragCoord.z - 0.0005) uvB = uvG;
      }
      refractedScene = vec3(
        texture(u_sceneColorCopy, uvR).r,
        texture(u_sceneColorCopy, uvG).g,
        texture(u_sceneColorCopy, uvB).b
      );
    } else {
      refractedScene = texture(u_sceneColorCopy, uvG).rgb;
    }

    float refrLinear = u_hasSceneDepthCopy == 1
      ? linearizeSceneDepth(sampleDepth, u_cameraNearFar, u_isOrtho)
      : bgLinear;
    float viewDelta = max(refrLinear - fragLinear, 0.0);
    opticalDepth = viewDelta;
    shoreDepth = rawDeltaDepth;

    // 3D World-Space Seabed Caustics reconstructed from sceneDepthCopy + invViewProjection
    if (u_hasSceneDepthCopy == 1 && sampleDepth < 0.9994) {
      vec3 seabedPos = reconstructWorldPosFromDepth(uvG, sampleDepth, u_invViewProjection);
      float vertDepth = max(v_worldPos.y - seabedPos.y, 0.0);
      opticalDepth = max(viewDelta * 0.72, vertDepth);
      shoreDepth = min(rawDeltaDepth, vertDepth);
      if (u_causticsIntensity > 0.001) {
        vec2 causticXZ = seabedPos.xz - (L.xz / max(L.y, 0.25)) * vertDepth * 0.65;
        vec3 caustics = evaluateChromaticCaustics(causticXZ, u_waterTime * u_causticsSpeed, u_causticsScale);
        float shallowIn = smoothstep(0.03, 0.3, vertDepth);
        float deepOut = exp(-vertDepth * u_causticsDepthFade);
        float sunFade = smoothstep(0.05, 0.32, L.y);
        refractedScene += caustics * u_sunColor * (u_causticsIntensity * shallowIn * deepOut * sunFade * 0.72);
      }
    }

    // Wavelength-dependent RGB Beer-Lambert water depth attenuation
    vec3 transmittance = exp(-opticalDepth * u_absorptionRgb);
    vec3 volumeColor = mix(u_deepColor, u_shallowColor, exp(-opticalDepth * 0.42));
    underwaterCol = refractedScene * transmittance + volumeColor * (1.0 - transmittance);
  } else {
    underwaterCol = mix(u_deepColor, u_shallowColor, 0.45);
  }

  vec3 waterRgb = mix(underwaterCol + sssGlow, reflectCol, fresnel) + sunGlitter;

  // 4. Dual-Source Lacy Seafoam: Crest Whitecaps + Shoreline Surf Wash + Interactive Splash Foam
  float foamNoise = evaluateSeafoamNoise(v_worldPos.xz, u_foamNoiseScale, u_waterTime);
  float crestFoam = smoothstep(
    u_foamCrestThreshold,
    u_foamCrestThreshold + 0.34,
    v_crest * (0.62 + 0.58 * foamNoise)
  ) * u_foamCrestIntensity;

  float shoreProx = clamp(1.0 - shoreDepth / max(u_foamShoreWidth, 0.05), 0.0, 1.0);
  float surfWave = sin(shoreDepth * 14.0 - u_waterTime * 3.0) * 0.5 + 0.5;
  float shoreLip = smoothstep(0.085, 0.0, shoreDepth) * (0.24 + 0.56 * foamNoise);
  float shoreSurf = smoothstep(0.5, 0.92, shoreProx * (0.55 + 0.45 * surfWave) * (0.45 + 0.78 * foamNoise));
  float shoreFoam = max(shoreLip, shoreSurf) * u_foamShoreIntensity;

  float interactFoam = clamp(splashFoam * (0.4 + 0.65 * foamNoise) * 0.62, 0.0, 0.72);
  float totalFoam = clamp(crestFoam + shoreFoam + interactFoam, 0.0, 1.0);

  vec3 foamLit = u_foamColor * (u_ambientSky * u_ambientIntensity + u_sunColor * (0.35 + 0.65 * NdotL) * u_sunIntensity * 0.52);
  vec3 finalRgb = mix(waterRgb, foamLit, totalFoam);
  finalRgb = applyWorldOverlay(finalRgb, v_worldPos);

  if (u_applyOutputEncoding == 1) {
    finalRgb = applyToneMappingAndGamma(finalRgb, u_toneMappingMode, u_exposure, u_gamma);
  }
  float outAlpha = u_hasSceneColorCopy == 1 ? 1.0 : clamp(0.68 + fresnel * 0.3 + totalFoam * 0.3, 0.0, 1.0);
  outColor = vec4(finalRgb, outAlpha);
  float waterRough = clamp(0.085 + u_normalDetailStrength * 0.55 + totalFoam * 0.24, 0.085, 0.36);
  float waterReflMask = u_ssrIntensity <= 0.001
    ? 0.0
    : clamp(0.28 * min(u_ssrIntensity, 1.5) * (1.0 - totalFoam * 0.9), 0.0, 0.85);
  outSurface = vec4(encodeOctNormal(N), waterRough, waterReflMask);
}
`;
