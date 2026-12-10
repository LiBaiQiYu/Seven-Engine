import { OCT_NORMAL_CHUNK, OUTPUT_ENCODING_CHUNK } from './shader-chunks';

/**
 * GLSL ES 3.00 shaders for Depth-Projected Box Decals (ADR-0020):
 * Reconstructs world position from `u_sceneDepthCopy`, transforms into decal box space,
 * evaluates 6 procedural/textured patterns (texture, rune-circle, scorch, crack, puddle, impact-ring),
 * and blends albedo/HDR emissive onto `COLOR_ATTACHMENT0` and wetness/roughness onto `COLOR_ATTACHMENT1`.
 */

export const DECAL_VERTEX_SHADER = `#version 300 es
precision highp float;

layout(location = 0) in vec3 a_position;

uniform mat4 u_model;
uniform mat4 u_viewProjection;

void main() {
  gl_Position = u_viewProjection * u_model * vec4(a_position, 1.0);
}
`;

export const DECAL_FRAGMENT_SHADER = `#version 300 es
precision highp float;

layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outSurface;

uniform sampler2D u_sceneDepthCopy;
uniform sampler2D u_albedoMap;
uniform int u_hasAlbedoMap;

uniform mat4 u_invViewProjection;
uniform mat4 u_invModel;
uniform vec2 u_viewportSize;
uniform vec3 u_projUp;

uniform vec3 u_sunDir;
uniform vec3 u_sunColor;
uniform float u_sunIntensity;
uniform vec3 u_ambientSky;
uniform vec3 u_ambientGround;
uniform float u_ambientIntensity;

uniform vec4 u_color;
uniform vec3 u_emissiveColor;
uniform float u_emissiveIntensity;
uniform float u_opacity;
uniform int u_pattern;
uniform float u_angleFade;
uniform float u_phase;

uniform int u_surfacePass;
uniform float u_roughnessOverride;

uniform int u_applyOutputEncoding;
uniform int u_toneMappingMode;
uniform float u_exposure;
uniform float u_gamma;

${OCT_NORMAL_CHUNK}
${OUTPUT_ENCODING_CHUNK}

float decalHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

float decalNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(decalHash(i), decalHash(i + vec2(1.0, 0.0)), u.x),
    mix(decalHash(i + vec2(0.0, 1.0)), decalHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float decalFbm(vec2 p) {
  return decalNoise(p) * 0.56 + decalNoise(p * 2.13 + vec2(3.7, -1.9)) * 0.29 + decalNoise(p * 4.41 - vec2(1.3, 5.2)) * 0.15;
}

void main() {
  vec2 screenUv = gl_FragCoord.xy / max(u_viewportSize, vec2(1.0));
  float rawDepth = texture(u_sceneDepthCopy, screenUv).r;
  if (rawDepth >= 0.9998) discard;

  vec4 worldClip = u_invViewProjection * vec4(screenUv * 2.0 - 1.0, rawDepth * 2.0 - 1.0, 1.0);
  vec3 worldPos = worldClip.xyz / max(abs(worldClip.w), 1e-5);
  vec3 localPos = (u_invModel * vec4(worldPos, 1.0)).xyz;
  if (abs(localPos.x) > 0.5 || abs(localPos.y) > 0.5 || abs(localPos.z) > 0.5) discard;

  vec3 dpdx = dFdx(worldPos);
  vec3 dpdy = dFdy(worldPos);
  vec3 surfN = cross(dpdx, dpdy);
  float nLen = length(surfN);
  surfN = nLen > 1e-6 ? surfN / nLen : u_projUp;
  if (dot(surfN, u_projUp) < 0.0) surfN = -surfN;

  float align = clamp(dot(surfN, u_projUp), 0.0, 1.0);
  float angleMask = smoothstep(u_angleFade * 0.45, max(u_angleFade, 0.08) + 0.25, align);
  float yFade = 1.0 - smoothstep(0.36, 0.5, abs(localPos.y));
  float boxMask = angleMask * yFade;
  if (boxMask <= 0.002) discard;

  vec2 uv = localPos.xz + vec2(0.5);
  vec2 p = localPos.xz * 2.0;
  float r = length(p);
  float ang = atan(p.y, p.x);

  vec3 baseCol = u_color.rgb;
  float alphaMask = 0.0;
  float emissiveMask = 0.0;
  float surfaceMask = 0.0;

  if (u_pattern == 0) {
    vec4 tex = u_hasAlbedoMap == 1 ? texture(u_albedoMap, uv) : vec4(1.0);
    baseCol *= pow(tex.rgb, vec3(2.2));
    vec2 edge = smoothstep(vec2(0.0), vec2(0.06), uv) * (1.0 - smoothstep(vec2(0.94), vec2(1.0), uv));
    alphaMask = tex.a * edge.x * edge.y;
    emissiveMask = alphaMask;
    surfaceMask = alphaMask;
  } else if (u_pattern == 1) {
    // Pattern 1: Arcane Rune Circle (concentric rings + rotating sigil ticks + inner hexagram)
    float outerRing = exp(-pow((r - 0.86) * 26.0, 2.0));
    float midRing = exp(-pow((r - 0.64) * 30.0, 2.0));
    float innerRing = exp(-pow((r - 0.34) * 28.0, 2.0));
    float ticks = smoothstep(0.45, 0.88, sin(ang * 18.0 + u_phase * 0.85)) *
      smoothstep(0.66, 0.70, r) * (1.0 - smoothstep(0.81, 0.85, r));
    float a1 = mod(ang + u_phase * 0.22 + 3.14159, 1.0472) - 0.5236;
    float hexDist = abs(r * cos(a1) - 0.44);
    float hexLine = exp(-pow(hexDist * 30.0, 2.0)) * (1.0 - smoothstep(0.60, 0.65, r));
    float coreGlow = exp(-r * r * 10.0) * (0.65 + 0.35 * sin(u_phase * 2.4));
    float sigil = clamp(outerRing + midRing * 0.9 + innerRing * 0.75 + ticks * 0.85 + hexLine * 0.85 + coreGlow * 0.55, 0.0, 1.0);
    float darkHalo = smoothstep(0.96, 0.68, r) * 0.26;
    alphaMask = clamp(max(darkHalo, sigil), 0.0, 1.0);
    emissiveMask = sigil * (0.85 + 0.2 * sin(u_phase * 2.8 - r * 5.0));
    surfaceMask = sigil * 0.65;
  } else if (u_pattern == 2) {
    // Pattern 2: Scorch Blast Crater (charred soot + glowing ember veins)
    float n = decalFbm(p * 3.1 + vec2(1.4, -2.3));
    float nr = r + (n - 0.5) * 0.34;
    float soot = 1.0 - smoothstep(0.32, 0.92, nr);
    float charCore = 1.0 - smoothstep(0.08, 0.56, nr);
    float veins = smoothstep(0.56, 0.78, decalFbm(p * 6.5)) * charCore;
    alphaMask = clamp(soot * 0.95, 0.0, 1.0);
    emissiveMask = veins * (0.75 + 0.25 * sin(u_phase * 3.2 + n * 6.0));
    baseCol *= mix(1.0, 0.35, charCore);
    surfaceMask = charCore * 0.7;
  } else if (u_pattern == 3) {
    // Pattern 3: Radiating Stone Fracture Cracks
    float warp = (decalFbm(p * 4.2) - 0.5) * 0.42;
    float spoke1 = abs(sin((ang + warp) * 4.0));
    float spoke2 = abs(sin((ang * 7.0 - warp * 1.4) + 1.1));
    float crackMain = (1.0 - smoothstep(0.02, 0.11, spoke1 * max(r, 0.22))) * (1.0 - smoothstep(0.55, 0.95, r));
    float crackSub = (1.0 - smoothstep(0.015, 0.075, spoke2 * max(r, 0.32))) * (1.0 - smoothstep(0.38, 0.78, r));
    float crater = exp(-r * r * 14.0) * 0.75;
    alphaMask = clamp(max(max(crackMain, crackSub * 0.85), crater), 0.0, 1.0);
    emissiveMask = clamp(crater * 0.5 + crackMain * 0.25, 0.0, 1.0);
    surfaceMask = 0.0;
  } else if (u_pattern == 4) {
    // Pattern 4: Glossy Rain Puddle (dark wet porous border + mirror-smooth reflective pool)
    float n = decalFbm(p * 2.4 + vec2(-2.1, 3.3));
    float shape = r + (n - 0.5) * 0.42;
    float dampRim = 1.0 - smoothstep(0.58, 0.96, shape);
    float poolCore = 1.0 - smoothstep(0.42, 0.72, shape);
    alphaMask = clamp(dampRim * 0.58 + poolCore * 0.24, 0.0, 0.85);
    surfaceMask = poolCore;
    emissiveMask = 0.0;
  } else if (u_pattern == 5) {
    // Pattern 5: Shockwave Impact Ring
    float ring1 = exp(-pow((r - 0.76) * 18.0, 2.0));
    float ring2 = exp(-pow((r - 0.52) * 24.0, 2.0)) * 0.65;
    float rays = smoothstep(0.55, 0.92, sin(ang * 24.0)) * smoothstep(0.45, 0.78, r) * (1.0 - smoothstep(0.80, 0.95, r));
    alphaMask = clamp(ring1 + ring2 + rays * 0.55, 0.0, 1.0);
    emissiveMask = alphaMask;
    surfaceMask = ring1 * 0.5;
  } else {
    // Pattern 6: Dendritic Glacial Frost & Cracked Ice Sheet (ADR-0024)
    float n = decalFbm(p * 3.8 + vec2(2.1, -1.7));
    float hexAng = abs(mod(ang + 3.14159, 1.0472) - 0.5236);
    float starR = r * (0.86 + hexAng * 0.34) + (n - 0.5) * 0.34;
    float iceSheet = 1.0 - smoothstep(0.32, 0.96, starR);
    float spokes = (1.0 - smoothstep(0.015, 0.095, hexAng * max(r, 0.25))) * (1.0 - smoothstep(0.52, 0.92, r));
    float subVeins = smoothstep(0.54, 0.76, decalFbm(p * 7.2 - vec2(n * 1.4))) * iceSheet;
    float frostRim = exp(-pow((starR - 0.78) * 11.0, 2.0)) * (0.65 + 0.35 * sin(u_phase * 2.5 + ang * 6.0));
    baseCol = mix(baseCol, vec3(0.82, 0.96, 1.0), clamp(spokes * 0.75 + subVeins * 0.65, 0.0, 1.0));
    alphaMask = clamp(iceSheet * 0.86 + spokes * 0.45, 0.0, 0.96);
    emissiveMask = clamp(spokes * 0.75 + frostRim * 0.85 + subVeins * 0.42, 0.0, 1.0);
    surfaceMask = iceSheet * 0.85;
  }

  float finalAlpha = clamp(alphaMask * boxMask * u_opacity, 0.0, 1.0);
  if (u_surfacePass == 1) {
    float sAlpha = clamp(surfaceMask * boxMask * u_opacity, 0.0, 1.0);
    if (sAlpha <= 0.002) discard;
    float rough = clamp(u_roughnessOverride >= 0.0 ? u_roughnessOverride : 0.055, 0.04, 1.0);
    outColor = vec4(0.0);
    outSurface = vec4(encodeOctNormal(u_projUp), rough, sAlpha);
    return;
  }

  if (finalAlpha <= 0.002) discard;

  float hemi = surfN.y * 0.5 + 0.5;
  vec3 ambient = mix(u_ambientGround, u_ambientSky, hemi) * u_ambientIntensity;
  float ndotl = max(dot(surfN, normalize(u_sunDir)), 0.0);
  vec3 direct = u_sunColor * (u_sunIntensity * ndotl * 0.68);
  vec3 col = baseCol * (ambient + direct) + u_emissiveColor * (u_emissiveIntensity * emissiveMask);

  if (u_applyOutputEncoding == 1) {
    col = applyToneMappingAndGamma(col, u_toneMappingMode, u_exposure, u_gamma);
  }
  outColor = vec4(max(col, vec3(0.0)), finalAlpha);
  outSurface = vec4(0.0);
}
`;
