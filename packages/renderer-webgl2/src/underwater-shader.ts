import { LINEAR_DEPTH_CHUNK } from './shader-chunks';
import { WATER_NOISE_AND_CAUSTICS_CHUNK } from './water-chunks';

/**
 * GLSL ES 3.00 Underwater Perspective Post-Process Shader (ADR-0017).
 * Runs in HDR linear space before Bloom Extract when camera is submerged:
 * - Liquid underwater screen refraction shimmer
 * - World-space seabed caustics reconstructed from scene depth + invViewProjection
 * - Wavelength-accurate RGB Beer-Lambert underwater distance fog
 * - Animated volumetric-style underwater sunlight shafts (God Rays) & gentle vignette
 */

export const UNDERWATER_POST_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 v_uv;

uniform sampler2D u_sceneColor;
uniform sampler2D u_sceneDepth;
uniform int u_hasSceneDepth;

uniform mat4 u_invViewProjection;
uniform vec3 u_cameraPos;
uniform vec2 u_cameraNearFar;
uniform int u_isOrtho;

uniform vec3 u_sunDir;
uniform vec3 u_sunColor;
uniform float u_sunIntensity;

uniform float u_waterLevel;
uniform float u_submersion;
uniform float u_time;
uniform vec3 u_fogColor;
uniform vec3 u_deepColor;
uniform vec3 u_absorptionRgb;
uniform float u_fogDensity;
uniform float u_causticsIntensity;
uniform float u_causticsScale;
uniform float u_causticsSpeed;
uniform float u_sunShaftIntensity;
uniform float u_distortionStrength;
uniform float u_vignette;

out vec4 outColor;
${LINEAR_DEPTH_CHUNK}
${WATER_NOISE_AND_CAUSTICS_CHUNK}

void main() {
  // Subtle organic liquid lens wobble damped smoothly toward viewport edges
  vec2 edgeDamp = smoothstep(vec2(0.0), vec2(0.08), v_uv) * smoothstep(vec2(1.0), vec2(0.92), v_uv);
  float edgeMask = edgeDamp.x * edgeDamp.y;
  vec2 wobble = vec2(
    sin(v_uv.y * 16.0 + u_time * 2.2) + 0.5 * cos(v_uv.x * 11.0 - u_time * 1.7),
    cos(v_uv.x * 14.0 + u_time * 1.9) + 0.5 * sin(v_uv.y * 19.0 - u_time * 2.4)
  ) * (0.0014 * u_distortionStrength * u_submersion * edgeMask);
  vec2 sampleUv = clamp(v_uv + wobble, vec2(0.001), vec2(0.999));

  vec3 baseCol = texture(u_sceneColor, sampleUv).rgb;
  vec3 result = baseCol;

  float depthBuf = u_hasSceneDepth == 1 ? texture(u_sceneDepth, sampleUv).r : 1.0;
  vec3 worldPos = reconstructWorldPosFromDepth(sampleUv, depthBuf, u_invViewProjection);
  vec3 rayVec = worldPos - u_cameraPos;
  float camDist = u_hasSceneDepth == 1 && depthBuf < 0.9995 ? length(rayVec) : 28.0;
  vec3 rayDir = normalize(rayVec + vec3(0.0, 1e-5, 0.0));

  // 1. World-space animated seabed caustics across all submerged surfaces
  if (u_hasSceneDepth == 1 && depthBuf < 0.9994 && u_causticsIntensity > 0.001) {
    float subDepth = u_waterLevel - worldPos.y;
    if (subDepth > 0.03) {
      vec3 dpx = dFdx(worldPos);
      vec3 dpy = dFdy(worldPos);
      vec3 surfN = normalize(cross(dpx, dpy) + vec3(0.0, 1e-5, 0.0));
      // Horizontal seabed has |surfN.y| ~ 1 while vertical pillar walls have |surfN.y| ~ 0
      float upMask = smoothstep(0.38, 0.78, abs(surfN.y));
      vec3 L = normalize(u_sunDir);
      vec2 causticXZ = worldPos.xz - (L.xz / max(L.y, 0.25)) * subDepth * 0.65;
      vec3 caustics = evaluateChromaticCaustics(causticXZ, u_time * u_causticsSpeed, u_causticsScale);
      float distFade = exp(-camDist * 0.055);
      float depthFade = exp(-subDepth * 0.18) * smoothstep(0.03, 0.24, subDepth);
      result += caustics * u_sunColor * (u_causticsIntensity * upMask * distFade * depthFade * 0.92);
    }
  }

  // 2. Wavelength-accurate RGB Beer-Lambert underwater distance fog (red absorbs first -> oceanic teal/blue)
  float fogScale = max(u_fogDensity, 0.001) * 10.0;
  vec3 transmittance = exp(-camDist * u_absorptionRgb * fogScale);
  // Looking upward toward Snell's Window lets brighter cyan-teal light penetrate
  float upT = clamp(rayDir.y * 0.5 + 0.5, 0.0, 1.0);
  vec3 ambientFog = mix(u_deepColor, u_fogColor, pow(upT, 0.7));
  // Preserve bright sky seen directly through Snell's Window above the surface
  float aboveSurfaceBoost = smoothstep(0.32, 0.72, rayDir.y) * step(u_waterLevel - 0.15, worldPos.y);
  vec3 effectiveTrans = mix(transmittance, max(transmittance, vec3(0.68)), aboveSurfaceBoost);
  result = result * effectiveTrans + ambientFog * (1.0 - effectiveTrans);

  // 3. Underwater Sunbeam Light Shafts (God Rays) streaming down through surface waves
  if (u_sunShaftIntensity > 0.001) {
    vec3 L = normalize(u_sunDir);
    float sunAlign = pow(max(dot(rayDir, L), 0.0), 4.0);
    float shaftPattern =
      0.5 +
      0.32 * sin(rayDir.x * 26.0 + rayDir.z * 19.0 - u_time * 1.4) +
      0.18 * cos(rayDir.x * 47.0 - rayDir.z * 31.0 + u_time * 2.1);
    float shaftMask = smoothstep(0.25, 0.95, shaftPattern) * smoothstep(-0.25, 0.65, rayDir.y);
    float distFactor = 1.0 - exp(-camDist * 0.12);
    vec3 shaftTint = mix(u_fogColor, u_sunColor, 0.45);
    result += shaftTint * (sunAlign * shaftMask * distFactor * u_sunShaftIntensity * 0.55);
  }

  // 4. Soft deep-sea peripheral vignette
  if (u_vignette > 0.001) {
    vec2 centered = v_uv - 0.5;
    float vig = 1.0 - dot(centered, centered) * u_vignette * 1.65;
    result *= clamp(vig, 0.35, 1.0);
  }

  result = mix(baseCol, result, clamp(u_submersion, 0.0, 1.0));
  outColor = vec4(result, 1.0);
}
`;
