import { LINEAR_DEPTH_CHUNK, OUTPUT_ENCODING_CHUNK } from './shader-chunks';

/**
 * GLSL ES 3.00 Camera-Facing HDR Ribbon / Trail Shaders (ADR-0024):
 * Expands centerline ribbon vertices `[pos, signedHalfWidth, tangent, u, color]` perpendicular
 * to the camera view ray in world space for zero-twist lightning bolts, fire trails & slash arcs.
 */

export const RIBBON_VERTEX_SHADER = `#version 300 es
precision highp float;

layout(location = 0) in vec4 a_posWidth;
layout(location = 1) in vec4 a_tangentUv;
layout(location = 2) in vec4 a_color;

uniform mat4 u_viewProjection;
uniform vec3 u_cameraPos;

out vec2 v_uv;
out vec4 v_color;

void main() {
  vec3 center = a_posWidth.xyz;
  float signedHalfWidth = a_posWidth.w;
  vec3 tangent = a_tangentUv.xyz;
  float tLen = length(tangent);
  tangent = tLen > 1e-5 ? tangent / tLen : vec3(0.0, 1.0, 0.0);

  vec3 toCam = normalize(u_cameraPos - center);
  vec3 side = cross(toCam, tangent);
  float sLen = length(side);
  if (sLen < 1e-4) {
    side = cross(vec3(0.0, 1.0, 0.0), tangent);
    sLen = max(length(side), 1e-4);
  }
  side /= sLen;

  vec3 worldPos = center + side * signedHalfWidth;
  gl_Position = u_viewProjection * vec4(worldPos, 1.0);
  v_uv = vec2(a_tangentUv.w, signedHalfWidth >= 0.0 ? 1.0 : 0.0);
  v_color = a_color;
}
`;

export const RIBBON_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 v_uv;
in vec4 v_color;

uniform float u_coreSharpness;
uniform float u_coreIntensity;
uniform float u_time;
uniform int u_premultiplied;

uniform int u_hasSceneDepth;
uniform sampler2D u_sceneDepth;
uniform vec2 u_viewportSize;
uniform vec2 u_cameraNearFar;
uniform int u_isOrtho;
uniform float u_softFadeDistance;
uniform int u_applyOutputEncoding;
uniform int u_toneMappingMode;
uniform float u_exposure;
uniform float u_gamma;

out vec4 outColor;
${LINEAR_DEPTH_CHUNK}
${OUTPUT_ENCODING_CHUNK}

void main() {
  float across = abs(v_uv.y * 2.0 - 1.0);
  float endFade = smoothstep(0.0, 0.04, v_uv.x) * smoothstep(1.0, 0.94, v_uv.x);
  float shimmer = 0.88 + 0.12 * sin(v_uv.x * 32.0 - u_time * 38.0);

  float core = exp(-pow(across, 1.65) * max(u_coreSharpness, 1.0));
  float halo = pow(clamp(1.0 - across, 0.0, 1.0), 1.9);

  vec3 hotCoreCol = mix(v_color.rgb, vec3(1.0, 0.99, 1.0), 0.82);
  vec3 rgb = (v_color.rgb * (halo * 1.45) + hotCoreCol * (core * u_coreIntensity)) * shimmer;
  float alpha = v_color.a * clamp(halo * 1.15 + core * 0.85, 0.0, 1.0) * endFade;

  if (u_hasSceneDepth == 1 && u_softFadeDistance > 0.001) {
    vec2 screenUV = gl_FragCoord.xy / max(u_viewportSize, vec2(1.0));
    float sceneZ = linearizeSceneDepth(texture(u_sceneDepth, screenUV).r, u_cameraNearFar, u_isOrtho);
    float fragZ = linearizeSceneDepth(gl_FragCoord.z, u_cameraNearFar, u_isOrtho);
    float softT = clamp((sceneZ - fragZ) / u_softFadeDistance, 0.0, 1.0);
    alpha *= softT * softT * (3.0 - 2.0 * softT);
  }

  if (alpha < 0.004) discard;

  if (u_applyOutputEncoding == 1) {
    rgb = applyToneMappingAndGamma(rgb, u_toneMappingMode, u_exposure, u_gamma);
  }

  if (u_premultiplied == 1) {
    outColor = vec4(rgb * alpha, alpha * 0.12);
  } else {
    outColor = vec4(rgb, alpha);
  }
}
`;
