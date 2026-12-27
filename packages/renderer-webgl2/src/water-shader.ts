import {
  LINEAR_DEPTH_CHUNK,
  NORMAL_PERTURB_CHUNK,
  OCT_NORMAL_CHUNK,
  OUTPUT_ENCODING_CHUNK,
  SHADOW_SAMPLING_CHUNK,
  WORLD_OVERLAY_CHUNK,
} from './shader-chunks';
import { SKY_VOLUMETRIC_CLOUDS_CHUNK } from './sky-clouds-chunk';
import { WATER_NOISE_AND_CAUSTICS_CHUNK } from './water-chunks';
import { WATER_DEBUG_CHUNK } from './water-debug-chunk';
import { WATER_LIGHTING_CHUNK } from './water-lighting-chunk';
import { WATERFALL_SHADING_CHUNK } from './waterfall-chunk';

/**
 * GLSL ES 3.00 Physical Liquid & Ocean Fragment Shader (ADR-0017 / ADR-0019 / ADR-0022):
 * 3-octave asymmetric capillary normal blending with distance AA, depth-scaled Snell refraction
 * with SceneColorPyramid turbidity blur, physically lit Beer-Lambert volume scattering,
 * GGX micro-facet sun glitter, volumetric sky-cloud reflection, underwater Snell's Window,
 * soft optical shoreline feathering, and porous lacy seafoam.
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
uniform highp float u_horizonFade;
uniform float u_unitsPerMeter;
uniform vec3 u_skyGround;
uniform vec3 u_ambientSky;
uniform vec3 u_ambientGround;
uniform float u_ambientIntensity;

uniform float u_waterTime;
uniform int u_waterfallMode;
uniform float u_waterfallFlowSpeed;
uniform float u_waterfallFoamIntensity;
uniform vec3 u_shallowColor;
uniform vec3 u_deepColor;
uniform vec3 u_absorptionRgb;
uniform float u_waterIor;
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
uniform float u_sceneColorPyramidMaxMip;
uniform int u_hasSceneDepthCopy;
uniform sampler2D u_sceneDepthCopy;
uniform vec2 u_viewportSize;

uniform int u_applyOutputEncoding;
uniform int u_toneMappingMode;
uniform float u_exposure;
uniform float u_gamma;
uniform float u_ssrIntensity;
uniform vec3 u_reflectionTint;
uniform float u_reflectionIntensity;
uniform float u_shoreEdgeDarken;
uniform float u_shoreDarkenWidth;
uniform int u_hasFlowMap;
uniform sampler2D u_flowMap;
uniform vec4 u_flowParams;
uniform vec4 u_canopyColorRough;
uniform float u_submergedLightScatter;
uniform vec2 u_sunGlitterTurbidity;
uniform int u_waterDebugView;

uniform int u_shadowEnabled;
uniform float u_shadowBias;
uniform float u_shadowNormalBias;
uniform int u_shadowPcf;
uniform sampler2D u_shadowMap;
uniform mat4 u_lightViewProjection;
uniform int u_csmCascadeCount;
uniform mat4 u_csmMatrices[4];
uniform vec4 u_csmSplits;
uniform float u_csmBlendFraction;
uniform vec4 u_viewRow2;

layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outSurface;
${NORMAL_PERTURB_CHUNK}
${OCT_NORMAL_CHUNK}
${LINEAR_DEPTH_CHUNK}
${SHADOW_SAMPLING_CHUNK}
${WATER_NOISE_AND_CAUSTICS_CHUNK}
${WATER_LIGHTING_CHUNK}
${SKY_VOLUMETRIC_CLOUDS_CHUNK}
${WORLD_OVERLAY_CHUNK}
${OUTPUT_ENCODING_CHUNK}
${WATER_DEBUG_CHUNK}
${WATERFALL_SHADING_CHUNK}

void main() {
  vec3 L = normalize(u_sunDir);
  vec3 toCam = u_cameraPos - v_worldPos;
  float camDist = length(toCam);
  vec3 V = toCam / max(camDist, 1e-4);

  if (u_waterfallMode == 1) {
    vec4 wf = evaluateWaterfallShading(v_worldPos, normalize(v_worldNormal), v_uv, V, L, max(u_waterIor, 1.001), v_crest);
    vec3 wfRgb = applyWorldOverlay(wf.rgb, v_worldPos);
    if (u_applyOutputEncoding == 1) {
      wfRgb = applyToneMappingAndGamma(wfRgb, u_toneMappingMode, u_exposure, u_gamma);
    }
    outColor = vec4(wfRgb, wf.a);
    outSurface = vec4(encodeOctNormal(normalize(v_worldNormal)), 0.14, 0.35);
    return;
  }

  // 1. Multi-Scale Liquid Normals: Gerstner macro + flow-advected ripples + live wake field
  vec3 macroN = normalize(v_worldNormal);
  vec2 flowUv = (v_worldPos.xz - u_interactionBounds.xy) * u_interactionBounds.zw;
  bool inFlow = u_hasFlowMap == 1 && flowUv.x >= 0.005 && flowUv.x <= 0.995 && flowUv.y >= 0.005 && flowUv.y <= 0.995;
  vec4 flowSample = inFlow ? texture(u_flowMap, flowUv) : vec4(0.5, 0.5, 1.0, 0.5);
  vec2 flowVec = (flowSample.rg * 2.0 - 1.0) * (u_flowParams.x * (0.25 + 0.75 * flowSample.b));
  float flowRelief = flowSample.a;
  bool useFlow = u_hasFlowMap == 1 && u_flowParams.x > 0.001;
  float flowCycle = max(u_flowParams.y, 0.5);
  float camDistM = camDist / max(u_unitsPerMeter, 1e-4);
  vec3 detailN = useFlow
    ? evaluateDualPhaseFlowNormal(v_worldPos.xz, u_waterTime, flowVec, flowCycle, u_normalDetailScaleA, u_normalDetailScaleB, u_normalScrollA, u_normalScrollB, u_normalDetailStrength, camDistM)
    : evaluateDetailWaveNormal(v_worldPos.xz, u_waterTime, u_normalDetailScaleA, u_normalDetailScaleB, u_normalScrollA, u_normalScrollB, u_normalDetailStrength, camDistM);
  vec3 N = blendNormalsWhiteout(macroN, detailN);

  if (u_hasNormalMap == 1) {
    vec3 blended = sampleFlowAdvectedNormalMap(u_normalMap, v_worldPos.xz, u_normalDetailScaleA, u_normalScrollA, u_normalScrollB, u_waterTime, flowVec, flowCycle, useFlow);
    float mapFade = 1.0 - smoothstep(20.0, 64.0, camDistM) * 0.45;
    N = perturbNormal(N, v_worldPos, v_worldPos.xz * (u_normalDetailScaleA * 0.35), blended, u_normalScale * 0.78 * mapFade);
  }

  float splashFoam = 0.0;
  vec2 rippleSlope = vec2(0.0);
  if (u_hasInteractionMap == 1) {
    vec2 iUv = (v_worldPos.xz - u_interactionBounds.xy) * u_interactionBounds.zw;
    if (iUv.x > 0.005 && iUv.x < 0.995 && iUv.y > 0.005 && iUv.y < 0.995) {
      vec4 inter = texture(u_interactionMap, iUv);
      rippleSlope = (inter.rg * 2.0 - 1.0) * 1.1;
      vec3 rippleN = normalize(vec3(rippleSlope.x, 1.0, rippleSlope.y));
      N = blendNormalsWhiteout(N, rippleN);
      splashFoam = inter.b;
    }
  }

  // 2. Underwater Underside View (!gl_FrontFacing): Physical Snell's Window (theta_c = asin(1/IOR)) + TIR
  float waterIor = max(u_waterIor, 1.001);
  if (!gl_FrontFacing) {
    vec3 Nu = -N;
    float cosTheta = clamp(dot(Nu, V), 0.0, 1.0);
    float sinCritSq = 1.0 / (waterIor * waterIor);
    float cosCrit = sqrt(max(1.0 - sinCritSq, 0.0));
    float snellMask = smoothstep(max(cosCrit - 0.10, 0.0), min(cosCrit + 0.09, 0.999), cosTheta);
    // Total internal reflection returns zero. Choose a finite direction before normalization.
    vec3 air = refract(-V, Nu, waterIor);
    vec3 refractedAirDir = normalize(length(air) < 0.01 ? vec3(V.x * 0.3, 1.0, V.z * 0.3) : air);
    vec3 windowSky = sampleSkyReflection(vec3(refractedAirDir.x, abs(refractedAirDir.y), refractedAirDir.z), L, 1.0);
    windowSky *= vec3(0.76, 0.96, 1.05);

    vec3 Runder = reflect(-V, Nu);
    float tirRipple = 0.65 + 0.35 * clamp(dot(Nu, vec3(0.0, -1.0, 0.0)), 0.0, 1.0);
    vec3 tirColor = mix(u_deepColor * 0.85, u_shallowColor * 0.5, tirRipple * clamp(1.0 - abs(Runder.y), 0.0, 1.0));
    vec3 underCol = mix(tirColor, windowSky, snellMask);
    float ringEdge = exp(-pow(abs(cosTheta - cosCrit) * 14.0, 2.0)) * 0.38;
    underCol += u_shallowColor * ringEdge;

    if (u_applyOutputEncoding == 1) {
      underCol = applyToneMappingAndGamma(underCol, u_toneMappingMode, u_exposure, u_gamma);
    }
    outColor = vec4(underCol, 1.0);
    outSurface = vec4(0.5, 0.5, 1.0, 0.0);
    return;
  }

  // 3. Above-Water Physical Liquid Shading (IOR-coupled Schlick Fresnel)
  float NdotV = clamp(dot(N, V), 0.0, 1.0);
  float NdotL = max(dot(N, L), 0.0);
  float iorF0 = pow((waterIor - 1.0) / (waterIor + 1.0), 2.0);
  float effF0 = mix(u_fresnelF0, iorF0, 0.85);
  float fresnel = clamp(effF0 + (1.0 - effF0) * pow(1.0 - NdotV, max(u_fresnelPower, 1.0)), 0.0, 1.0);

  // Sky + volumetric cloud reflection & crisp GGX micro-facet diamond sun glitter
  float sunShadow = 1.0;
  if (u_shadowEnabled == 1) {
    if (u_csmCascadeCount > 1) {
      float viewZ = -dot(vec4(v_worldPos, 1.0), u_viewRow2);
      sunShadow = sampleCsmShadow(
        u_shadowMap, v_worldPos, macroN, u_shadowNormalBias, viewZ, u_csmMatrices, u_csmSplits,
        u_csmCascadeCount, u_csmBlendFraction, u_shadowBias, NdotL, u_shadowPcf
      );
    } else {
      vec4 sc = u_lightViewProjection * vec4(v_worldPos + macroN * u_shadowNormalBias, 1.0);
      sunShadow = sampleDirectionalShadow(u_shadowMap, sc, u_shadowBias, NdotL, u_shadowPcf);
    }
  }
  float bankMask = (1.0 - smoothstep(0.06, 0.86, v_shoreFactor)) * clamp(u_flowParams.z, 0.0, 1.0);
  vec3 skyReflRaw = sampleSkyReflection(reflect(-V, N), L, u_sunGlitterTurbidity.x);
  vec3 canopyTint = mix(u_ambientSky * u_ambientIntensity, skyReflRaw, clamp(dot(u_reflectionTint, vec3(0.333)), 0.0, 1.0));
  vec3 reflectCol = mix(canopyTint, skyReflRaw * u_reflectionTint, 0.72) * u_reflectionIntensity;
  reflectCol = mix(reflectCol, u_canopyColorRough.rgb * (0.45 + 0.55 * u_ambientIntensity), bankMask);
  float waveTilt = clamp(length(N.xz - macroN.xz) * 1.65, 0.0, 1.0);
  float effFresnel = clamp(fresnel * (1.0 - bankMask * 0.58) + waveTilt * 0.06 * (1.0 - bankMask * 0.45), 0.0, 1.0);
  // Microfacet roughness varies with local wave slope, distance footprint and grazing angle.
  float waveRough = clamp(length(N.xz - macroN.xz) * 0.9, 0.0, 0.35);
  float specRough = clamp(
    u_canopyColorRough.w + waveRough * 0.22 + smoothstep(6.0, 48.0, camDistM) * 0.04 + (1.0 - NdotV) * 0.015,
    0.025, 0.36
  );
  // Dielectric GGX weighted by Schlick Fresnel F(V·H): F0≈0.02 rather than metal-like reflectance.
  float ggxTight = evaluateWaterSpecularFresnelGGX(N, V, L, specRough, effF0);
  float ggxGlint = evaluateWaterSpecularFresnelGGX(N, V, L, clamp(specRough * 2.2, 0.1, 0.3), effF0) * 0.25;
  vec3 sunGlitter = u_sunColor * ((ggxTight + ggxGlint) * u_sunIntensity * sunShadow * u_sunGlitterTurbidity.x);

  // Subsurface emerald light strictly through thin backlit wave crests (zero flat-water jelly glow)
  float thinCrest = pow(clamp(v_crest, 0.0, 1.0), 1.5) * smoothstep(0.12, 0.68, v_shoreFactor);
  float backScatter = pow(clamp(dot(V, normalize(-L + N * 0.38)), 0.0, 1.0), 3.6);
  vec3 sssGlow = u_shallowColor * u_sunColor * (backScatter * thinCrest * u_sunIntensity * sunShadow * 0.56);

  // Physically lit water volume irradiance (eliminates unlit glowing-jelly look).
  // Low-light readability: moonlit sky ambient still scatters through the water volume when the
  // night LUT crushes deep shadows; bounded so daylight/dusk energy stays unchanged.
  vec3 ambientIrr = u_ambientSky * (u_ambientIntensity * 0.92);
  float ambientLum = dot(ambientIrr, vec3(0.2126, 0.7152, 0.0722));
  float nightScatterLift = clamp(0.28 / max(ambientLum, 0.02), 1.0, 2.2);
  vec3 waterIrradiance = ambientIrr * nightScatterLift + u_sunColor * ((0.24 + 0.76 * max(L.y, 0.0)) * u_sunIntensity * (0.26 + 0.74 * sunShadow) * 0.35);

  vec3 underwaterCol;
  vec3 rawBg = vec3(0.0);
  vec3 bgTransWeight = vec3(0.0);
  vec3 refractedScene = vec3(0.0);
  float opticalDepth = 2.8;
  float shoreDepth = 2.8;
  float debugVertDepth = 0.0;
  if (u_hasSceneColorCopy == 1) {
    vec2 screenUV = gl_FragCoord.xy / max(u_viewportSize, vec2(1.0));
    rawBg = texture(u_sceneColorCopy, screenUV).rgb;
    float rawDepth = u_hasSceneDepthCopy == 1 ? waterDepthAt(screenUV) : 1.0;
    float bgLinear = u_hasSceneDepthCopy == 1
      ? linearizeSceneDepth(rawDepth, u_cameraNearFar, u_isOrtho)
      : 10.0;
    float fragLinear = linearizeSceneDepth(gl_FragCoord.z, u_cameraNearFar, u_isOrtho);
    float rawDeltaDepth = max(bgLinear - fragLinear, 0.0);
    float rawVertDepth = rawDeltaDepth;
    if (u_hasSceneDepthCopy == 1 && rawDepth < 0.9994) {
      vec3 rawSeabed = reconstructWorldPosFromDepth(screenUV, rawDepth, u_invViewProjection);
      rawVertDepth = max(v_worldPos.y - rawSeabed.y, 0.0);
    }

    // True Snell's Law viewing-angle + wave-slope refraction attenuated at shallow intersections.
    float depthScale = smoothstep(0.02, 0.28, rawVertDepth) * clamp(rawVertDepth / 1.15, 0.0, 1.35);
    float distAtten = clamp(10.5 / max(fragLinear, 3.0), 0.28, 1.25);
    vec3 refractN = normalize(vec3(
      N.x * 0.88 + detailN.x * 0.32 + rippleSlope.x * 0.48,
      max(N.y, 0.25),
      N.z * 0.88 + detailN.z * 0.32 + rippleSlope.y * 0.48
    ));
    vec3 snellRay = refract(-V, refractN, 1.0 / waterIor);
    vec3 rayDeflection = snellRay + V;
    vec3 deltaView = (u_viewMatrix * vec4(rayDeflection, 0.0)).xyz;
    vec2 refractOffset = deltaView.xy * (0.115 * u_refractionStrength) * depthScale * distAtten;
    vec2 uvG = clamp(screenUV + refractOffset, vec2(0.002), vec2(0.998));

    // Smooth 2-step foreground depth guard eliminates hard jelly halos around pillars & rocks
    float sampleDepth = rawDepth;
    if (u_hasSceneDepthCopy == 1) {
      float refrDepth = waterDepthAt(uvG);
      if (refrDepth < gl_FragCoord.z - 0.0004) {
        refractOffset *= 0.35;
        uvG = clamp(screenUV + refractOffset, vec2(0.002), vec2(0.998));
        refrDepth = waterDepthAt(uvG);
        if (refrDepth < gl_FragCoord.z - 0.0004) {
          uvG = screenUV;
          refractOffset = vec2(0.0);
          sampleDepth = rawDepth;
        } else {
          sampleDepth = refrDepth;
        }
      } else {
        sampleDepth = refrDepth;
      }
    }

    float refrLinear = u_hasSceneDepthCopy == 1
      ? linearizeSceneDepth(sampleDepth, u_cameraNearFar, u_isOrtho)
      : bgLinear;
    float viewDelta = max(refrLinear - fragLinear, 0.0);
    opticalDepth = viewDelta;
    shoreDepth = min(rawDeltaDepth, rawVertDepth);

    vec3 seabedPos = v_worldPos;
    float vertDepth = rawVertDepth;
    bool hasSeabed = u_hasSceneDepthCopy == 1 && sampleDepth < 0.9994;
    if (hasSeabed) {
      seabedPos = reconstructWorldPosFromDepth(uvG, sampleDepth, u_invViewProjection);
      vertDepth = max(v_worldPos.y - seabedPos.y, 0.0);
      opticalDepth = max(viewDelta * 0.72, vertDepth);
      shoreDepth = min(shoreDepth, vertDepth);
    }
    debugVertDepth = hasSeabed ? vertDepth : shoreDepth;

    // SceneColorPyramid depth-dependent turbidity blur (ADR-0019 / ADR-0136)
    float turb = u_sunGlitterTurbidity.y;
    float turbidityLod = u_sceneColorPyramidMaxMip > 0.01
      ? clamp((smoothstep(max(0.06, 0.65 - turb * 0.5), max(1.2, 5.2 - turb * 2.2), opticalDepth)
          + turb * 0.36 * smoothstep(0.05, 0.35, shoreDepth)) * min(u_sceneColorPyramidMaxMip, 1.85), 0.0, 1.85)
      : 0.0;

    if (u_chromaticDispersion > 0.001) {
      vec2 disp = refractOffset * (u_chromaticDispersion * 0.36);
      vec2 uvR = clamp(uvG + disp, vec2(0.002), vec2(0.998));
      vec2 uvB = clamp(uvG - disp, vec2(0.002), vec2(0.998));
      if (u_hasSceneDepthCopy == 1) {
        if (waterDepthAt(uvR) < gl_FragCoord.z - 0.0004) uvR = uvG;
        if (waterDepthAt(uvB) < gl_FragCoord.z - 0.0004) uvB = uvG;
      }
      refractedScene = vec3(
        textureLod(u_sceneColorCopy, uvR, turbidityLod).r,
        textureLod(u_sceneColorCopy, uvG, turbidityLod).g,
        textureLod(u_sceneColorCopy, uvB, turbidityLod).b
      );
    } else {
      refractedScene = textureLod(u_sceneColorCopy, uvG, turbidityLod).rgb;
    }

    // 3D World-Space Seabed Caustics projected strictly along sunlit refracted rays
    if (hasSeabed && u_causticsIntensity > 0.001) {
      vec2 causticXZ = seabedPos.xz - (L.xz / max(L.y, 0.25)) * vertDepth * 0.62;
      vec3 caustics = evaluateChromaticCaustics(causticXZ, u_waterTime * u_causticsSpeed, u_causticsScale);
      float shallowIn = smoothstep(0.03, 0.28, vertDepth);
      float deepOut = exp(-vertDepth * u_causticsDepthFade);
      float sunFade = smoothstep(0.06, 0.30, L.y);
      refractedScene += caustics * u_sunColor * (u_causticsIntensity * shallowIn * deepOut * sunFade * sunShadow * 0.98);
    }

    float effOptDepth = max(0.03, opticalDepth + (0.5 - flowRelief) * u_flowParams.w * smoothstep(0.05, 0.45, shoreDepth));
    vec3 transmittance = exp(-effOptDepth * (u_absorptionRgb + vec3(turb * 0.75)));
    vec3 volumeColor = mix(u_deepColor, u_shallowColor, exp(-effOptDepth * 0.46)) * waterIrradiance;
    float edgeDark = 1.0;
    if (u_shoreEdgeDarken > 0.001) {
      edgeDark = 1.0 - (1.0 - smoothstep(0.0, max(u_shoreDarkenWidth, 0.05), shoreDepth)) * clamp(u_shoreEdgeDarken, 0.0, 0.85);
    }
    underwaterCol = refractedScene * transmittance * edgeDark + volumeColor * (1.0 - transmittance) * edgeDark;
    bgTransWeight = transmittance * edgeDark;
  } else {
    underwaterCol = mix(u_deepColor, u_shallowColor, 0.45) * waterIrradiance;
    debugVertDepth = 2.8;
  }

  vec3 dynSpecular = vec3(0.0);
  vec3 dynLights = evaluateWaterDynamicLights(v_worldPos, N, V, specRough, effF0, u_shallowColor, effFresnel, u_waterTime, u_submergedLightScatter, dynSpecular);
  vec3 dynScatter = max(dynLights - dynSpecular, vec3(0.0)) * (u_hasSceneColorCopy == 1 ? clamp(smoothstep(0.04, 0.55, opticalDepth), 0.15, 1.0) : 1.0);
  dynLights = dynSpecular + dynScatter;
  vec3 waterRgb = mix(underwaterCol + sssGlow, reflectCol, effFresnel) + sunGlitter + dynLights;

  // 4. Porous Lacy Seafoam: Crest Whitecaps + Breaking Surf Lace + Interactive Ripples
  float foamNoise = evaluateSeafoamNoise(v_worldPos.xz, u_foamNoiseScale, u_waterTime);
  float crestFoam = smoothstep(u_foamCrestThreshold, u_foamCrestThreshold + 0.30, v_crest * (0.58 + 0.62 * foamNoise)) * u_foamCrestIntensity;
  float shoreProx = clamp(1.0 - shoreDepth / max(u_foamShoreWidth, 0.05), 0.0, 1.0);
  float surfWave = sin(shoreDepth * 13.0 - u_waterTime * 2.6 + foamNoise * 2.2) * 0.5 + 0.5;
  float shoreLip = smoothstep(0.006, 0.032, shoreDepth) * smoothstep(0.11, 0.025, shoreDepth) * smoothstep(0.24, 0.72, foamNoise) * 0.58;
  float shoreSurf = smoothstep(0.015, 0.06, shoreDepth) * smoothstep(0.56, 0.94, shoreProx * (0.48 + 0.52 * surfWave) * (0.38 + 0.85 * foamNoise)) * 0.72;
  float shoreFoam = max(shoreLip, shoreSurf) * u_foamShoreIntensity;
  float interactFoam = clamp(splashFoam * smoothstep(0.18, 0.76, foamNoise) * 0.55, 0.0, 0.68);
  float totalFoam = clamp(crestFoam + shoreFoam + interactFoam, 0.0, 0.92);

  vec3 foamLit = u_foamColor * (u_ambientSky * u_ambientIntensity + u_sunColor * (0.35 + 0.65 * NdotL) * u_sunIntensity * sunShadow * 0.48);
  vec3 finalRgb;
  if (u_hasSceneColorCopy == 1) {
    float sb = smoothstep(0.0, 0.11, shoreDepth);
    float kw = (1.0 - effFresnel) * (1.0 - totalFoam);
    vec3 bgPart = mix(rawBg, refractedScene * bgTransWeight * kw, sb);
    vec3 bgWeight = mix(vec3(1.0), bgTransWeight * kw, sb);
    vec3 ownWater = ((underwaterCol - refractedScene * bgTransWeight) + sssGlow) * (1.0 - effFresnel) + reflectCol * effFresnel + sunGlitter + dynLights;
    vec3 ownPart = mix(vec3(0.0), mix(ownWater, foamLit, totalFoam), sb);
    finalRgb = bgPart + applyWorldOverlay(ownPart, v_worldPos) - applyWorldOverlay(vec3(0.0), v_worldPos) * bgWeight;
    if (u_horizonFade > 0.0) finalRgb = mix(applyWorldOverlay(u_skyHorizon, v_worldPos), finalRgb, smoothstep(0.0, u_horizonFade, 1.0 - v_uv.y));
  } else {
    vec3 fb = mix(waterRgb, foamLit, totalFoam);
    if (u_horizonFade > 0.0) fb = mix(u_skyHorizon, fb, smoothstep(0.0, u_horizonFade, 1.0 - v_uv.y));
    finalRgb = applyWorldOverlay(fb, v_worldPos);
  }
  if (u_waterDebugView > 0) {
    vec3 directSpec = sunGlitter + dynSpecular;
    vec3 dbgCol = applyWaterDebugView(
      u_waterDebugView, finalRgb, opticalDepth, u_deepColor, u_shallowColor,
      float(u_hasSceneColorCopy), N, specRough, effFresnel, reflectCol, directSpec, debugVertDepth
    );
    if (u_applyOutputEncoding == 1) dbgCol = applyToneMappingAndGamma(dbgCol, u_toneMappingMode, u_exposure, u_gamma);
    outColor = vec4(dbgCol, 1.0);
    outSurface = vec4(encodeOctNormal(N), specRough, 0.0);
    return;
  }
  if (u_applyOutputEncoding == 1) {
    finalRgb = applyToneMappingAndGamma(finalRgb, u_toneMappingMode, u_exposure, u_gamma);
  }
  float outAlpha = u_hasSceneColorCopy == 1 ? 1.0 : clamp(0.68 + fresnel * 0.3 + totalFoam * 0.3, 0.0, 1.0);
  outColor = vec4(finalRgb, outAlpha);
  float waterRough = clamp(0.062 + u_normalDetailStrength * 0.13 + totalFoam * 0.34, 0.062, 0.38);
  float waterReflMask = u_ssrIntensity <= 0.001 ? 0.0 : clamp(0.24 * min(u_ssrIntensity, 1.5) * (1.0 - totalFoam * 0.92) * smoothstep(0.02, 0.24, shoreDepth), 0.0, 0.82);
  outSurface = vec4(encodeOctNormal(N), waterRough, waterReflMask);
}
`;
