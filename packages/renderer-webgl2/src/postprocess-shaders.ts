import { GLSL_LATTICE_NOISE } from './glsl-lattice-noise';
import { GLSL_PAPER } from './glsl-paper';
import { GLSL_SKY_NOISE } from './glsl-sky-noise';
import { GLSL_SINGULARITY } from './glsl-singularity';
import { GLSL_SEASCAPE } from './glsl-seascape';
import { GLSL_SKYSCAPE } from './glsl-skyscape';
import { FOLIAGE_WIND_VERTEX_CHUNK } from './foliage-wind-chunk';
import { SKINNING_UBO_CHUNK } from './gl-skinning-ubo';
import { OUTPUT_ENCODING_CHUNK } from './shader-chunks';
import { SKY_VOLUMETRIC_CLOUDS_CHUNK } from './sky-clouds-chunk';
import { DISSOLVE_NOISE_CHUNK } from './surface-fx-chunk';
import { CLIPPING_PLANES_CHUNK } from './gl-clipping';

/**
 * Depth-only directional shadow shaders and fullscreen post-processing shaders (GLSL ES 3.00).
 */

export const SHADOW_DEPTH_VERTEX_SHADER = `#version 300 es
precision highp float;

${SKINNING_UBO_CHUNK}

layout(location = 0) in vec3 a_position;
layout(location = 2) in vec2 a_texcoord;
layout(location = 5) in vec4 a_joints;
layout(location = 6) in vec4 a_weights;

uniform mat4 u_model;
uniform mat4 u_lightViewProjection;
uniform vec2 u_uvScale;
uniform vec2 u_uvOffset;
uniform int u_skinningEnabled;
uniform vec4 u_ext[8];
out vec3 v_worldPos;
out vec2 v_uv;
${FOLIAGE_WIND_VERTEX_CHUNK}
/*__URE_EXT_VS_HEADER__*/
void main() {
  vec4 localPos = vec4(a_position, 1.0);
  if (u_skinningEnabled == 1) {
    ivec4 j = clamp(ivec4(a_joints + 0.5), ivec4(0), ivec4(MAX_SKIN_JOINTS - 1));
    mat4 skinMat =
      a_weights.x * u_jointMatrices[j.x] +
      a_weights.y * u_jointMatrices[j.y] +
      a_weights.z * u_jointMatrices[j.z] +
      a_weights.w * u_jointMatrices[j.w];
    localPos = skinMat * localPos;
  }
  vec4 worldPos = u_model * localPos;
  if (u_foliageWindEnabled == 1) {
    worldPos.xyz += computeFoliageWindOffset(localPos.xyz, worldPos.xyz, u_model[3].xyz);
  }
  /*__URE_EXT_VS_HOOK__*/
  v_worldPos = worldPos.xyz;
  v_uv = a_texcoord * u_uvScale + u_uvOffset;
  gl_PointSize = 1.0;
  gl_Position = u_lightViewProjection * worldPos;
}
`;

export const SHADOW_DEPTH_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec3 v_worldPos;
in vec2 v_uv;

uniform float u_alphaCutoff;
uniform float u_baseAlpha;
uniform int u_hasBaseColorMap;
uniform sampler2D u_baseColorMap;
uniform float u_dissolveProgress;
uniform float u_dissolveNoiseScale;
${DISSOLVE_NOISE_CHUNK}
${CLIPPING_PLANES_CHUNK}
void main() {
  if (isClippedByPlanes(v_worldPos)) discard;
  if (u_alphaCutoff > 0.0) {
    float a = u_baseAlpha * (u_hasBaseColorMap == 1 ? texture(u_baseColorMap, v_uv).a : 1.0);
    if (a < u_alphaCutoff) discard;
  }
  if (u_dissolveProgress > 0.001) {
    if (sfxFbm3(v_worldPos * u_dissolveNoiseScale) < u_dissolveProgress) discard;
  }
  // Depth-only pass: hardware writes gl_FragCoord.z to DEPTH_ATTACHMENT.
}
`;

export const POSTPROCESS_VERTEX_SHADER = `#version 300 es
precision highp float;

out vec2 v_uv;

void main() {
  vec2 pos = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  v_uv = pos;
  gl_Position = vec4(pos * 2.0 - 1.0, 0.0, 1.0);
}
`;

export const POSTPROCESS_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 v_uv;

uniform sampler2D u_sceneColor;
uniform sampler2D u_bloomMap;
uniform int u_bloomEnabled;
uniform float u_bloomIntensity;
uniform int u_toneMappingMode;
uniform float u_exposure;
uniform float u_gamma;
uniform float u_contrast;
uniform float u_saturation;
uniform float u_vignette;
uniform vec2 u_texelSize;
uniform float u_sharpenStrength;
uniform float u_chromaticAberration;
uniform float u_filmGrain;
uniform float u_grainTime;
precision highp int;
uniform float u_paperSketch;
${GLSL_PAPER}
uniform sampler2D u_overlayMap;
uniform int u_overlayActive;
uniform float u_overlayReveal;
uniform int u_overlayPaperGrid;
uniform float u_overlayGridDpr;
uniform vec3 u_overlayPaperColor;
uniform vec3 u_overlayGridColor;
uniform vec3 u_overlayInkColor;
uniform float u_overlayInkOpacity;
uniform int u_overlayUseInkColor;
uniform float u_viewportHeight;
uniform float u_temperature;
uniform float u_tint;
uniform vec3 u_whiteBalance;
uniform vec3 u_lift;
uniform vec3 u_gradeGamma;
uniform vec3 u_gain;
uniform sampler2D u_lutA;
uniform sampler2D u_lutB;
uniform int u_hasLutA;
uniform int u_hasLutB;
uniform float u_lutBlend;
uniform float u_lutIntensity;
uniform float u_lutSize;

out vec4 outColor;
${OUTPUT_ENCODING_CHUNK}
vec3 sampleColorGradingLut(sampler2D lutTex, vec3 srgb, float lutSize) {
  float n = max(lutSize, 2.0);
  float maxIdx = n - 1.0;
  float bScaled = clamp(srgb.b, 0.0, 1.0) * maxIdx;
  float b0 = floor(bScaled);
  float b1 = min(b0 + 1.0, maxIdx);
  float bFrac = bScaled - b0;
  float uInSlice = (clamp(srgb.r, 0.0, 1.0) * maxIdx + 0.5) / n;
  float v = (clamp(srgb.g, 0.0, 1.0) * maxIdx + 0.5) / n;
  vec2 uv0 = vec2((b0 + uInSlice) / n, v);
  vec2 uv1 = vec2((b1 + uInSlice) / n, v);
  return mix(texture(lutTex, uv0).rgb, texture(lutTex, uv1).rgb, bFrac);
}
float filmGrainHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec2 centered = v_uv * 2.0 - 1.0;
  vec3 hdr = texture(u_sceneColor, v_uv).rgb;

  // Contrast-Adaptive Sharpening (CAS) after TAA to preserve crisp stone & rune micro-detail
  if (u_sharpenStrength > 0.001) {
    vec3 n = texture(u_sceneColor, clamp(v_uv + vec2(0.0, u_texelSize.y), vec2(0.001), vec2(0.999))).rgb;
    vec3 s = texture(u_sceneColor, clamp(v_uv - vec2(0.0, u_texelSize.y), vec2(0.001), vec2(0.999))).rgb;
    vec3 e = texture(u_sceneColor, clamp(v_uv + vec2(u_texelSize.x, 0.0), vec2(0.001), vec2(0.999))).rgb;
    vec3 w = texture(u_sceneColor, clamp(v_uv - vec2(u_texelSize.x, 0.0), vec2(0.001), vec2(0.999))).rgb;
    vec3 minC = min(hdr, min(min(n, s), min(e, w)));
    vec3 maxC = max(hdr, max(max(n, s), max(e, w)));
    vec3 amp = clamp(min(minC, max(vec3(2.0) - maxC, vec3(0.0))) / max(maxC, vec3(1e-4)), vec3(0.0), vec3(1.0));
    float sharpenW = -mix(0.0, 0.19, clamp(u_sharpenStrength, 0.0, 1.0));
    vec3 wRgb = sqrt(amp) * sharpenW;
    hdr = max((hdr + (n + s + e + w) * wRgb) / max(vec3(1.0) + 4.0 * wRgb, vec3(0.1)), vec3(0.0));
  }

  // Optional radial lens Chromatic Aberration (stronger toward screen edges)
  if (u_chromaticAberration > 0.001) {
    vec2 caOffset = centered * (dot(centered, centered) * u_chromaticAberration * 0.009);
    float rCh = texture(u_sceneColor, clamp(v_uv + caOffset, vec2(0.001), vec2(0.999))).r;
    float bCh = texture(u_sceneColor, clamp(v_uv - caOffset, vec2(0.001), vec2(0.999))).b;
    hdr = vec3(mix(hdr.r, rCh, 0.85), hdr.g, mix(hdr.b, bCh, 0.85));
  }

  if (u_bloomEnabled == 1) {
    hdr += texture(u_bloomMap, v_uv).rgb * u_bloomIntensity;
  }

  // White-balance temperature & tint shift + linear RGB multiplier in linear HDR space
  if (abs(u_temperature) > 0.001 || abs(u_tint) > 0.001) {
    vec3 wb = vec3(
      1.0 + u_temperature * 0.16 + u_tint * 0.06,
      1.0 - u_tint * 0.1,
      1.0 - u_temperature * 0.16 + u_tint * 0.06
    );
    hdr *= max(wb, vec3(0.4));
  }
  hdr *= max(u_whiteBalance, vec3(0.05));

  vec3 exposed = max(hdr * u_exposure, vec3(0.0));

  vec3 mapped = exposed;
  if (u_toneMappingMode == 1) {
    mapped = toneMapReinhard(exposed);
  } else if (u_toneMappingMode == 2) {
    mapped = toneMapAces(exposed);
  } else if (u_toneMappingMode == 3) {
    mapped = toneMapAgx(exposed);
  } else if (u_toneMappingMode == 4) {
    mapped = toneMapNeutral(exposed);
  }

  // Lift / Gamma / Gain grading in post-tonemap linear space (identity at defaults)
  mapped = max(mapped * u_gain + u_lift * (1.0 - mapped), vec3(0.0));
  mapped = pow(mapped, vec3(1.0) / max(u_gradeGamma, vec3(0.05)));

  // Color grading: contrast & saturation in post-tonemap linear space
  mapped = max((mapped - 0.5) * u_contrast + 0.5, vec3(0.0));
  float luma = dot(mapped, vec3(0.2126, 0.7152, 0.0722));
  mapped = mix(vec3(luma), mapped, u_saturation);

  // Subtle radial vignette
  float vig = 1.0 - dot(centered, centered) * u_vignette * 0.45;
  mapped *= clamp(vig, 0.25, 1.0);

  vec3 finalSrgb = abs(u_gamma - 2.2) < 0.01
    ? linearToSrgb(mapped)
    : pow(clamp(mapped, 0.0, 1.0), vec3(1.0 / max(u_gamma, 0.1)));

  // Dual 3D Color Grading LUT lookup with smooth GPU Day/Dusk/Night crossfade (ADR-0026)
  if (u_hasLutA == 1 && u_lutIntensity > 0.001) {
    vec3 gradedA = sampleColorGradingLut(u_lutA, finalSrgb, u_lutSize);
    vec3 graded = gradedA;
    if (u_hasLutB == 1 && u_lutBlend > 0.001) {
      vec3 gradedB = sampleColorGradingLut(u_lutB, finalSrgb, u_lutSize);
      graded = mix(gradedA, gradedB, clamp(u_lutBlend, 0.0, 1.0));
    }
    finalSrgb = mix(finalSrgb, graded, clamp(u_lutIntensity, 0.0, 1.0));
  }

  // Optional animated photographic film grain
  if (u_filmGrain > 0.001) {
    float g = filmGrainHash(gl_FragCoord.xy + vec2(fract(u_grainTime * 17.3) * 251.0, fract(u_grainTime * 31.7) * 197.0)) - 0.5;
    finalSrgb = clamp(finalSrgb + vec3(g * u_filmGrain), 0.0, 1.0);
  }

  if(u_paperSketch>0.0)finalSrgb=mix(finalSrgb,drawing(v_uv,vec2(textureSize(u_sceneColor,0))),min(1.0,u_paperSketch));
  if (u_overlayActive == 1) {
    vec4 ov = texture(u_overlayMap, v_uv);
    vec3 sheet;
    if (u_overlayPaperGrid == 1) {
      vec2 cssPx = vec2(gl_FragCoord.x, u_viewportHeight - gl_FragCoord.y) / max(u_overlayGridDpr, 1.0);
      float g5 = (fract(cssPx.x / 5.0) <= 0.2 || fract(cssPx.y / 5.0) <= 0.2) ? 0.12 : 0.0;
      float g25 = (fract(cssPx.x / 25.0) <= 0.04 || fract(cssPx.y / 25.0) <= 0.04) ? 0.22 : 0.0;
      float g50 = (fract(cssPx.x / 50.0) <= 0.02 || fract(cssPx.y / 50.0) <= 0.02) ? 0.35 : 0.0;
      float line = max(g5, max(g25, g50));
      vec3 paper = mix(u_overlayPaperColor, u_overlayGridColor, line);
      vec3 fg = u_overlayUseInkColor == 1 ? u_overlayInkColor : ov.rgb;
      sheet = mix(paper, fg, clamp(ov.a * u_overlayInkOpacity, 0.0, 1.0));
    } else {
      sheet = mix(finalSrgb, ov.rgb, clamp(ov.a, 0.0, 1.0));
    }
    finalSrgb = mix(sheet, finalSrgb, clamp(u_overlayReveal, 0.0, 1.0));
  }
  outColor = vec4(finalSrgb, 1.0);
}
`;

export const SKY_VERTEX_SHADER = `#version 300 es
precision highp float;

out vec2 v_ndc;

void main() {
  vec2 uv = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vec2 ndc = uv * 2.0 - 1.0;
  v_ndc = ndc;
  // Pin fullscreen triangle to far depth plane (z = 1.0 in NDC) for zero overdraw behind opaque geometry
  gl_Position = vec4(ndc, 1.0, 1.0);
}
`;

export const SKY_FRAGMENT_SHADER = `#version 300 es
precision highp float;
precision highp int;

in vec2 v_ndc;

uniform mat4 u_invViewProjection;
uniform vec3 u_sunDir;
uniform vec3 u_sunColor;
uniform vec3 u_skyZenith;
uniform vec3 u_skyHorizon;
uniform vec3 u_skyGround;
uniform float u_skyIntensity;
uniform float u_sunDiscSize;
uniform float u_sunHaloIntensity;
uniform int u_applyOutputEncoding;
uniform int u_toneMappingMode;
uniform float u_exposure;
uniform float u_gamma;

layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outSurface;
${OUTPUT_ENCODING_CHUNK}
${GLSL_LATTICE_NOISE}
${SKY_VOLUMETRIC_CLOUDS_CHUNK}
${GLSL_SKY_NOISE}
${GLSL_SEASCAPE}
${GLSL_SKYSCAPE}
uniform vec4 u_disk[200];
uniform float u_spin;
uniform int u_hasDisk;
${GLSL_SINGULARITY}
uniform vec4 u_lens;
uniform vec4 u_flow;
uniform vec4 u_seascape;
uniform vec2 u_travel;
void main() {
  if(u_lens.x>0.0 && u_lens.w>0.0){
    vec3 scene=singularity(v_ndc,u_lens,u_flow)*u_skyIntensity;
    if(u_applyOutputEncoding==1)scene=applyToneMappingAndGamma(scene,u_toneMappingMode,u_exposure,u_gamma);
    outColor=vec4(scene,1.0);
    outSurface=vec4(0.5,0.5,1.0,0.0);
    return;
  }
  if(u_seascape.x>0.0){
    vec2 p=vec2(v_ndc.x*0.5*u_seascape.x,v_ndc.y*0.5+u_seascape.y-0.5);
    vec2 sunPos=vec2((u_seascape.z-0.5)*u_seascape.x,u_seascape.w);
    vec3 scene;
    if(p.y>=0.0){
      scene=skyscape(p,sunPos,u_travel.x,u_travel.y,u_skyHorizon,u_skyZenith,u_cloudsEnabled==1?u_cloudCoverage:0.0);
    }else{
      scene=seascape(vec2(p.x,-p.y),sunPos,u_travel.x,u_travel.y,u_skyHorizon,u_skyZenith);
    }
    scene*=u_skyIntensity;
    if(u_applyOutputEncoding==1)scene=applyToneMappingAndGamma(scene,u_toneMappingMode,u_exposure,u_gamma);
    outColor=vec4(scene,1.0);
    outSurface=vec4(0.5,0.5,1.0,0.0);
    return;
  }
  vec4 nearP = u_invViewProjection * vec4(v_ndc, -1.0, 1.0);
  vec4 farP = u_invViewProjection * vec4(v_ndc, 1.0, 1.0);
  vec3 nearW = nearP.xyz / max(abs(nearP.w), 1e-5) * sign(nearP.w == 0.0 ? 1.0 : nearP.w);
  vec3 farW = farP.xyz / max(abs(farP.w), 1e-5) * sign(farP.w == 0.0 ? 1.0 : farP.w);
  vec3 dir = normalize(farW - nearW);

  float up = dir.y;
  vec3 skyGrad = up >= 0.0
    ? mix(u_skyHorizon, u_skyZenith, pow(clamp(up, 0.0, 1.0), 0.55))
    : mix(u_skyHorizon * 0.72, u_skyGround, smoothstep(0.0, -0.35, up));

  // Subtle atmospheric scattering glow near the horizon band
  float horizonBand = exp(-abs(up) * 8.5);
  vec3 color = (skyGrad + u_skyHorizon * (horizonBand * 0.22)) * u_skyIntensity;

  // Solar Mie halo + crisp HDR solar disc aligned with directional sun
  vec3 sunL = normalize(u_sunDir);
  float sunCos = max(dot(dir, sunL), 0.0);
  float aboveHorizon = smoothstep(-0.08, 0.06, up);
  float halo = (pow(sunCos, 10.0) * 0.35 + pow(sunCos, 72.0) * 0.9) * u_sunHaloIntensity;
  float discOuter = cos(max(u_sunDiscSize, 0.005));
  float discInner = cos(max(u_sunDiscSize * 0.62, 0.003));
  float disc = smoothstep(discOuter, discInner, sunCos) * 4.5;
  color += u_sunColor * ((halo + disc) * aboveHorizon);

  vec4 clouds = evaluateVolumetricSkyClouds(dir, sunL, u_sunColor, u_skyZenith, u_skyHorizon);
  color = mix(color, clouds.rgb, clamp(clouds.a, 0.0, 1.0));

  if (u_applyOutputEncoding == 1) {
    color = applyToneMappingAndGamma(color, u_toneMappingMode, u_exposure, u_gamma);
  }
  outColor = vec4(color, 1.0);
  outSurface = vec4(0.5, 0.5, 1.0, 0.0);
}
`;
