import { OPTICAL_SURFACE_CHUNK } from './optical-surface-chunks';
import {
  LINEAR_DEPTH_CHUNK,
  NORMAL_PERTURB_CHUNK,
  OCT_NORMAL_CHUNK,
  OUTPUT_ENCODING_CHUNK,
  WORLD_OVERLAY_CHUNK,
} from './shader-chunks';

/**
 * GLSL ES 3.00 shaders for Depth-Aware Optical Surfaces (ADR-0014 / ADR-0016):
 * - Style 0 (`lens`): Optical cloak & curved crystal lenses with skeletal Depth Pre-Pass.
 * - Style 1 (`water`): Planar surface refraction with animated ripples, Beer-Lambert depth tint & shoreline foam.
 * - Style 2 (`shield`): Curved refractive energy dome with triplanar hex honeycomb & HDR depth-intersection seam.
 */

export const DEPTH_PREPASS_FRAGMENT_SHADER = `#version 300 es
precision highp float;
void main() {
  // Depth-only pass (color writes masked off by RenderPipelineState.colorWrite = false).
}
`;

export const REFRACTION_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec3 v_worldPos;
in vec3 v_worldNormal;
in vec2 v_uv;
in vec4 v_shadowCoord;
in float v_localY;
in vec4 v_instanceColor;

uniform vec4 u_baseColor;
uniform vec3 u_emissive;
uniform vec4 u_ext[8];
uniform float u_roughness;
uniform float u_normalScale;
uniform int u_hasBaseColorMap;
uniform sampler2D u_baseColorMap;
uniform int u_hasNormalMap;
uniform sampler2D u_normalMap;

uniform vec3 u_cameraPos;
uniform mat4 u_viewMatrix;
uniform vec2 u_cameraNearFar;
uniform int u_isOrtho;
uniform vec3 u_ambientSky;
uniform vec3 u_ambientGround;
uniform float u_ambientIntensity;
uniform vec3 u_sunDir;
uniform vec3 u_sunColor;
uniform float u_sunIntensity;

uniform float u_transmission;
uniform float u_ior;
uniform float u_refractionThickness;
uniform float u_chromaticDispersion;
uniform vec3 u_fresnelRimColor;
uniform float u_fresnelRimIntensity;
uniform float u_fresnelPower;
uniform vec3 u_refractionTint;
uniform int u_refractionQuality;
uniform int u_refractionStyle;
uniform float u_refractionPhase;
uniform float u_refractionWaveScale;
uniform float u_refractionWaveStrength;
uniform float u_depthAbsorption;
uniform float u_intersectionEdgeWidth;
uniform vec3 u_intersectionEdgeColor;
uniform float u_intersectionEdgeIntensity;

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

layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outSurface;
${NORMAL_PERTURB_CHUNK}
${OCT_NORMAL_CHUNK}
${LINEAR_DEPTH_CHUNK}
${OPTICAL_SURFACE_CHUNK}
${WORLD_OVERLAY_CHUNK}
${OUTPUT_ENCODING_CHUNK}
/*__URE_EXT_FS_HEADER__*/
void main() {
  vec4 texColor = u_hasBaseColorMap == 1 ? texture(u_baseColorMap, v_uv) : vec4(1.0);
  vec3 texLinear = u_hasBaseColorMap == 1 ? srgbToLinear(texColor.rgb) : vec3(1.0);
  vec3 albedo = u_baseColor.rgb * texLinear;

  vec3 baseN = normalize(v_worldNormal);
  if (!gl_FrontFacing) baseN = -baseN;
  vec3 N = baseN;
  if (u_hasNormalMap == 1) {
    vec3 mapN = texture(u_normalMap, v_uv).xyz;
    N = perturbNormal(N, v_worldPos, v_uv, mapN, u_normalScale);
  }

  float waterCaustic = 0.0;
  vec3 waterDeltaN = vec3(0.0);
  float shieldHex = 0.0;
  float shieldScan = 0.0;

  if (u_refractionStyle == 1) {
    vec3 waveN = evaluateWaterWaveNormal(
      v_worldPos,
      u_refractionWaveScale,
      u_refractionPhase,
      u_refractionWaveStrength,
      waterCaustic
    );
    waterDeltaN = waveN - vec3(0.0, 1.0, 0.0);
    N = normalize(N + waterDeltaN);
  } else if (u_refractionStyle == 2) {
    evaluateShieldPattern(
      v_worldPos,
      baseN,
      u_refractionWaveScale,
      u_refractionPhase,
      shieldHex,
      shieldScan
    );
    float ripple = sin(v_worldPos.y * 8.0 - u_refractionPhase * 5.0 + v_worldPos.x * 3.0);
    N = normalize(N + vec3(ripple, 0.0, -ripple) * (u_refractionWaveStrength * 0.09));
  }

  vec2 screenUV = gl_FragCoord.xy / max(u_viewportSize, vec2(1.0));
  float fragLinear = linearizeSceneDepth(gl_FragCoord.z, u_cameraNearFar, u_isOrtho);
  float bgLinear = u_hasSceneDepthCopy == 1
    ? linearizeSceneDepth(texture(u_sceneDepthCopy, screenUV).r, u_cameraNearFar, u_isOrtho)
    : 100000.0;
  vec3 shadedWorldPos = v_worldPos;
  float effRoughness = u_roughness;
  float effMetallic = 0.0;
  float effTransmission = u_transmission;
  float effThickness = u_refractionThickness;
  float effAlpha = 1.0;
  vec3 emissive = u_emissive;
  /*__URE_EXT_FS_HOOK__*/

  vec3 V = normalize(u_cameraPos - shadedWorldPos);
  vec3 L = normalize(u_sunDir);
  vec3 H = normalize(V + L);

  float NdotV = clamp(dot(N, V), 0.0, 1.0);
  float NdotL = max(dot(N, L), 0.0);
  float fresnel = pow(1.0 - NdotV, max(u_fresnelPower, 1.0));

  float hemi = N.y * 0.5 + 0.5;
  vec3 ambient = mix(u_ambientGround, u_ambientSky, hemi) * u_ambientIntensity;
  vec3 litSurface = albedo * (ambient + u_sunColor * (NdotL * u_sunIntensity * 0.45));
  litSurface = applyWorldOverlay(litSurface, shadedWorldPos);

  float specExp = mix(128.0, 12.0, clamp(effRoughness, 0.04, 1.0));
  float spec = pow(max(dot(N, H), 0.0), specExp) * (0.25 + 0.85 * fresnel);
  vec3 specularGlint = u_sunColor * (spec * u_sunIntensity * (u_refractionStyle == 1 ? 0.9 : 0.55));

  vec3 rimGlow = u_fresnelRimColor * (fresnel * u_fresnelRimIntensity);

  if (u_hasSceneColorCopy == 0) {
    vec3 fallbackRgb = litSurface + rimGlow + specularGlint + emissive;
    if (u_refractionStyle == 2) {
      fallbackRgb += u_fresnelRimColor * (shieldHex * (0.3 + 0.6 * fresnel + 0.5 * shieldScan));
    }
    if (u_applyOutputEncoding == 1) {
      fallbackRgb = applyToneMappingAndGamma(fallbackRgb, u_toneMappingMode, u_exposure, u_gamma);
    }
    float fallbackAlpha = clamp((1.0 - effTransmission) + fresnel * 0.62, 0.14, 0.94) * effAlpha;
    outColor = vec4(fallbackRgb, fallbackAlpha);
    if (u_refractionStyle == 1) {
      outSurface = vec4(encodeOctNormal(N), 0.06, 0.22);
    } else if (u_refractionStyle == 0 && effTransmission > 0.72) {
      outSurface = vec4(0.5, 0.5, 0.0, 0.0);
    } else {
      outSurface = vec4(0.5, 0.5, 0.15, 0.0);
    }
    return;
  }

  float origDist = max(length(v_worldPos - u_cameraPos), 1e-4);
  float hitDist = length(shadedWorldPos - u_cameraPos);
  float fragHitLinear = fragLinear * (hitDist / origDist);
  float deltaDepth = u_hasSceneDepthCopy == 1 ? max(bgLinear - fragHitLinear, 0.0) : 1.5;

  float iorDelta = max(u_ior - 1.0, 0.0);
  vec2 refractOffset;
  if (u_refractionStyle == 1) {
    float shoreDamp = smoothstep(0.02, 0.42, deltaDepth);
    vec3 deltaView = (u_viewMatrix * vec4(waterDeltaN, 0.0)).xyz;
    refractOffset = -deltaView.xy * (0.19 * iorDelta * effThickness) * shoreDamp;
  } else {
    vec3 Nview = normalize((u_viewMatrix * vec4(N, 0.0)).xyz);
    refractOffset = -Nview.xy * (0.052 * iorDelta * effThickness) * (0.55 + 0.95 * fresnel);
  }
  vec2 uvG = clamp(screenUV + refractOffset, vec2(0.002), vec2(0.998));

  // Foreground depth guard in linear depth prevents closer opaque objects from bleeding into refraction
  if (u_hasSceneDepthCopy == 1) {
    float bgDepthG = linearizeSceneDepth(texture(u_sceneDepthCopy, uvG).r, u_cameraNearFar, u_isOrtho);
    if (bgDepthG < fragHitLinear - 0.02) {
      uvG = screenUV;
      refractOffset = vec2(0.0);
    }
  }

  // Thickness approximation + SceneColorPyramid roughness blur LOD (ADR-0019)
  float thicknessProxy = clamp(
    effThickness * (0.45 + 0.55 * (1.0 - NdotV)) * smoothstep(0.02, 0.9, deltaDepth),
    0.0,
    2.0
  );
  float roughBlur = clamp(effRoughness * effRoughness * 1.45 + effRoughness * 0.25 * thicknessProxy, 0.0, 1.0);
  float sampleLod = u_sceneColorPyramidMaxMip > 0.01 ? roughBlur * u_sceneColorPyramidMaxMip : 0.0;

  vec3 refractedBg;
  if (u_refractionQuality >= 2 && u_chromaticDispersion > 0.001) {
    vec2 disp = refractOffset * (u_chromaticDispersion * 0.45);
    vec2 uvR = clamp(uvG + disp, vec2(0.002), vec2(0.998));
    vec2 uvB = clamp(uvG - disp, vec2(0.002), vec2(0.998));
    if (u_hasSceneDepthCopy == 1) {
      if (linearizeSceneDepth(texture(u_sceneDepthCopy, uvR).r, u_cameraNearFar, u_isOrtho) < fragHitLinear - 0.02) uvR = uvG;
      if (linearizeSceneDepth(texture(u_sceneDepthCopy, uvB).r, u_cameraNearFar, u_isOrtho) < fragHitLinear - 0.02) uvB = uvG;
    }
    refractedBg = vec3(
      textureLod(u_sceneColorCopy, uvR, sampleLod).r,
      textureLod(u_sceneColorCopy, uvG, sampleLod).g,
      textureLod(u_sceneColorCopy, uvB, sampleLod).b
    );
  } else {
    refractedBg = textureLod(u_sceneColorCopy, uvG, sampleLod).rgb;
  }

  if (u_refractionStyle == 3) {
    // Dimensional Arcane Portal Vortex (ADR-0022): circular disc + spiral nebula + glowing plasma rim
    vec2 pp = v_uv * 2.0 - 1.0;
    float pr = length(pp);
    if (pr > 1.0) discard;
    float ang = atan(pp.y, pp.x);
    float spiral = ang + (1.0 - pr) * 4.6 - u_refractionPhase * 1.9;
    float swirl1 = 0.5 + 0.5 * sin(spiral * 3.0 + pr * 7.0);
    float swirl2 = 0.5 + 0.5 * cos(spiral * 5.0 - pr * 11.0 - u_refractionPhase * 1.2);
    float coreVoid = smoothstep(0.08, 0.78, pr);
    vec2 vortexUv = clamp(
      screenUV + vec2(cos(spiral), sin(spiral)) * ((1.0 - pr) * 0.055 * u_refractionThickness),
      vec2(0.002),
      vec2(0.998)
    );
    vec3 bgSwirl = texture(u_sceneColorCopy, vortexUv).rgb;
    vec3 nebula = mix(u_refractionTint * 0.35, u_fresnelRimColor * 0.95, swirl1 * 0.65 + swirl2 * 0.35);
    float rimRing = exp(-pow((pr - 0.87) * 14.0, 2.0)) + exp(-pow((pr - 0.76) * 18.0, 2.0)) * 0.45;
    vec2 starGrid = (pp + vec2(cos(u_refractionPhase * 0.15), sin(u_refractionPhase * 0.12)) * 0.1) * 34.0;
    vec2 starLocal = fract(starGrid) - 0.5;
    float starSpark = pow(fract(sin(dot(floor(starGrid), vec2(12.9898, 78.233))) * 43758.5453), 14.0);
    float stars = starSpark * exp(-dot(starLocal, starLocal) * 26.0) * (1.0 - pr);
    vec3 portalCol = mix(nebula * (0.45 + 0.9 * swirl1) + vec3(stars * 3.5), bgSwirl * u_refractionTint * 1.15, smoothstep(0.62, 0.94, pr) * 0.55);
    portalCol += u_fresnelRimColor * (rimRing * u_fresnelRimIntensity * (0.85 + 0.25 * swirl2)) + u_refractionTint * (coreVoid * 0.4);
    float outerFade = 1.0 - smoothstep(0.86, 1.0, pr);
    vec3 rawBg = texture(u_sceneColorCopy, screenUV).rgb;
    portalCol = mix(rawBg, portalCol, outerFade);
    if (u_applyOutputEncoding == 1) {
      portalCol = applyToneMappingAndGamma(portalCol, u_toneMappingMode, u_exposure, u_gamma);
    }
    outColor = vec4(portalCol, 1.0);
    outSurface = vec4(0.5, 0.5, 0.12, 0.0);
    return;
  }

  vec3 extraGlow = vec3(0.0);
  if (u_refractionStyle == 1) {
    // Beer-Lambert shallow-to-deep optical water absorption + caustics + depth shoreline foam
    float beer = u_depthAbsorption > 0.001 ? exp(-deltaDepth * u_depthAbsorption) : 1.0;
    vec3 deepWater = applyWorldOverlay(albedo * 0.48, shadedWorldPos);
    refractedBg = mix(deepWater, refractedBg * u_refractionTint, clamp(beer, 0.16, 1.0));
    float shallowClear = smoothstep(0.03, 0.25, deltaDepth) * clamp(beer, 0.15, 1.0);
    refractedBg += applyWorldOverlay(u_sunColor * (waterCaustic * 0.18 * shallowClear), shadedWorldPos);

    if (u_intersectionEdgeWidth > 0.001 && u_intersectionEdgeIntensity > 0.001) {
      float foamBand = smoothstep(u_intersectionEdgeWidth, 0.0, deltaDepth);
      float foamNoise = 0.65 + 0.35 * sin(shadedWorldPos.x * 5.2 + shadedWorldPos.z * 5.2 - u_refractionPhase * 3.4);
      float foam = foamBand * foamBand * foamNoise;
      extraGlow += applyWorldOverlay(u_intersectionEdgeColor * (foam * u_intersectionEdgeIntensity), shadedWorldPos);
    }
    extraGlow += applyWorldOverlay(u_ambientSky * (fresnel * 0.42), shadedWorldPos);
  } else if (u_refractionStyle == 2) {
    refractedBg *= u_refractionTint;
    float seam = u_intersectionEdgeWidth > 0.001
      ? pow(clamp(1.0 - deltaDepth / u_intersectionEdgeWidth, 0.0, 1.0), 2.1)
      : 0.0;
    float hexGlow = shieldHex * (0.28 + 0.85 * fresnel + 0.85 * shieldScan + 1.25 * seam);
    extraGlow += u_fresnelRimColor * (hexGlow * 0.72 + shieldScan * 0.16);
    extraGlow += u_intersectionEdgeColor * (seam * u_intersectionEdgeIntensity);
  } else {
    refractedBg *= u_refractionTint;
  }

  float effectiveTransmission = clamp(effTransmission * (1.0 - fresnel * 0.25), 0.0, 1.0);
  vec3 finalRgb = mix(litSurface, refractedBg, effectiveTransmission) + rimGlow + specularGlint + emissive + extraGlow;
  if (effAlpha < 0.999) {
    vec3 rawBg = textureLod(u_sceneColorCopy, screenUV, 0.0).rgb;
    finalRgb = mix(rawBg, finalRgb, effAlpha);
  }

  if (u_applyOutputEncoding == 1) {
    finalRgb = applyToneMappingAndGamma(finalRgb, u_toneMappingMode, u_exposure, u_gamma);
  }
  outColor = vec4(finalRgb, 1.0);
  if (u_refractionStyle == 1) {
    outSurface = vec4(encodeOctNormal(N), 0.06, 0.22);
  } else if (u_refractionStyle == 0 && effTransmission > 0.72) {
    // Tag optically cloaked / stealthed lenses with (B=0, A=0): no self-SSR & no solid mirror block in water
    outSurface = vec4(0.5, 0.5, 0.0, 0.0);
  } else {
    // Energy shields & frosted glass: no opaque SSR plastered on self, while allowing glow to reflect in water
    outSurface = vec4(0.5, 0.5, 0.15, 0.0);
  }
}
`;
