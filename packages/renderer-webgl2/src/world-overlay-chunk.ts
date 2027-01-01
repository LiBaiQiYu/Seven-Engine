/**
 * GLSL ES 3.00 World-Space Overlay & Fog-of-War Shader Chunk (ADR-0013 / MOBA Vision Edge Polish):
 * - C2 quintic-filtered `u_worldOverlayMap` sampling eliminates bilinear diamond/staircase creases
 * - Organic 2-octave procedural mist breakup exclusively within the live↔memory↔unseen transition frontier
 * - Velvety cool-indigo atmospheric veil along vision borders while keeping fully visible terrain crisp
 */
export const WORLD_OVERLAY_CHUNK = `
uniform int u_worldOverlayEnabled;
uniform sampler2D u_worldOverlayMap;
uniform vec4 u_worldOverlayBounds;
uniform float u_worldOverlayMinBrightness;
uniform float u_worldOverlayDesaturation;
uniform vec3 u_worldOverlayUnseenTint;
uniform vec3 u_worldOverlayHighlightColor;
uniform vec3 u_worldOverlayAccentColor;

float ovHash21(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

float ovNoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(ovHash21(i), ovHash21(i + vec2(1.0, 0.0)), u.x),
    mix(ovHash21(i + vec2(0.0, 1.0)), ovHash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

vec3 applyWorldOverlay(vec3 linearColor, vec3 worldPos) {
  if (u_worldOverlayEnabled == 0) {
    return linearColor;
  }
  vec2 uv = clamp(
    (worldPos.xz - u_worldOverlayBounds.xy) * u_worldOverlayBounds.zw,
    vec2(0.0),
    vec2(1.0)
  );
  // C2 quintic texel-space smoothing eliminates grid-aligned diamond artifacts across diagonal cliffs
  vec2 texSize = max(vec2(textureSize(u_worldOverlayMap, 0)), vec2(1.0));
  vec2 st = uv * texSize + 0.5;
  vec2 iuv = floor(st);
  vec2 fuv = fract(st);
  vec2 qf = fuv * fuv * fuv * (fuv * (fuv * 6.0 - 15.0) + 10.0);
  vec2 smoothUv = clamp((iuv + qf - 0.5) / texSize, vec2(0.0), vec2(1.0));
  vec4 mask = texture(u_worldOverlayMap, smoothUv);

  float rawVis = mask.r;
  // Organic painterly mist breakup restricted strictly to transition frontiers
  // (avoids saturating over explored memory fog plateau at 0.40)
  float liveFrontier = smoothstep(0.46, 0.74, rawVis) * (1.0 - smoothstep(0.74, 0.99, rawVis));
  float shroudFrontier = smoothstep(0.02, 0.19, rawVis) * (1.0 - smoothstep(0.19, 0.36, rawVis));
  float edgeBand = clamp(liveFrontier + shroudFrontier * 0.55, 0.0, 1.0);
  float wisp = 0.5;
  if (edgeBand > 0.01) {
    vec2 wp = worldPos.xz * 0.34;
    wisp = ovNoise2(wp) * 0.64 + ovNoise2(wp * 2.25 + vec2(5.7, -3.4)) * 0.36;
  }
  float vis = clamp(rawVis + (wisp - 0.5) * 0.14 * edgeBand, 0.0, 1.0);
  float smoothVis = smoothstep(0.015, 0.985, vis);
  float shadeT = 1.0 - smoothVis;

  float luma = dot(linearColor, vec3(0.2126, 0.7152, 0.0722));
  vec3 desat = mix(linearColor, vec3(luma), u_worldOverlayDesaturation * shadeT);
  float brightness = mix(u_worldOverlayMinBrightness, 1.0, smoothVis);
  vec3 coolTint = mix(vec3(1.0), vec3(0.85, 0.92, 1.08), shadeT * 0.65);
  vec3 shaded = desat * coolTint * brightness + u_worldOverlayUnseenTint * (shadeT * 0.18);

  // Softly frame the live-vision border with cool atmospheric veil
  float frontierVeil = smoothstep(0.08, 0.85, liveFrontier) * (0.45 + 0.55 * wisp);
  shaded = mix(shaded, shaded * 0.86 + u_worldOverlayUnseenTint * 0.2, frontierVeil * 0.26);

  shaded += u_worldOverlayHighlightColor * (mask.g * 0.85);
  shaded += u_worldOverlayAccentColor * (mask.b * 0.65);
  return shaded;
}
`;
