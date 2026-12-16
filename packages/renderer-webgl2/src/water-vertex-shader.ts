/**
 * GLSL ES 3.00 4-Wave Gerstner Vertex Displacement Shader (ADR-0017).
 * Computes exact trochoidal XZ + Y displacement, analytical tangent/bitangent surface normal,
 * Jacobian crest factor, and baked shoreline wave damping via interaction map.
 */

export const WATER_VERTEX_SHADER = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;

layout(location = 0) in vec3 a_position;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec2 a_uv;

uniform mat4 u_model;
uniform mat4 u_viewProjection;
uniform float u_waterTime;
uniform int u_waterfallMode;
uniform float u_waterfallFlowSpeed;
uniform highp float u_horizonFade;
uniform vec4 u_gerstnerWaves[4];
uniform vec4 u_gerstnerParams[4];
uniform float u_shoreWaveDamping;
uniform int u_hasInteractionMap;
uniform sampler2D u_interactionMap;
uniform vec4 u_interactionBounds;

out vec3 v_worldPos;
out vec3 v_worldNormal;
out vec2 v_uv;
out float v_crest;
out float v_shoreFactor;

const float TWO_PI = 6.28318530718;
const float GRAVITY = 9.81;

void main() {
  vec4 baseWorld = u_model * vec4(a_position, 1.0);
  vec3 pos = baseWorld.xyz;

  if (u_waterfallMode == 1) {
    vec3 wNorm = normalize(mat3(u_model) * a_normal);
    float vClamped = clamp(a_uv.y, 0.0, 1.0);
    float fallEnv = smoothstep(0.0, 0.14, vClamped) * (0.35 + 0.65 * vClamped);
    float tFlow = u_waterTime * max(u_waterfallFlowSpeed, 0.15);
    float accelV = vClamped + vClamped * vClamped * 0.5;
    float p1 = a_uv.x * 22.0 + sin(accelV * 6.0 - tFlow * 2.2) * 0.8;
    float p2 = accelV * 13.5 - tFlow * 4.8;
    float p3 = a_uv.x * 38.0 - accelV * 19.0 + tFlow * 6.2;
    float wave = (sin(p1) * cos(p2) * 0.19 + sin(p3) * 0.085) * fallEnv;
    pos += wNorm * wave;

    // Analytical normal perturbation matching the traveling 3D waterfall swells
    float dWaveU = (cos(p1) * cos(p2) * 0.16 + cos(p3) * 0.12) * fallEnv;
    float dWaveV = (-sin(p1) * sin(p2) * 0.24 - cos(p3) * 0.14) * fallEnv;
    vec3 perturbedN = normalize(wNorm + vec3(-dWaveU * 0.65, dWaveV * 0.55, 0.0));

    v_worldPos = pos;
    v_worldNormal = perturbedN;
    v_uv = a_uv;
    v_crest = clamp(wave * 3.8 + 0.5, 0.0, 1.0);
    v_shoreFactor = 1.0;
    gl_Position = u_viewProjection * vec4(pos, 1.0);
    return;
  }

  float shoreFactor = 1.0;
  if (u_hasInteractionMap == 1) {
    vec2 iUv = (pos.xz - u_interactionBounds.xy) * u_interactionBounds.zw;
    if (iUv.x >= 0.0 && iUv.x <= 1.0 && iUv.y >= 0.0 && iUv.y <= 1.0) {
      vec4 inter = textureLod(u_interactionMap, iUv, 0.0);
      shoreFactor = inter.a;
    }
  }

  float shoreScale = 1.0 - u_shoreWaveDamping * (1.0 - shoreFactor);

  if(u_horizonFade>0.0)shoreScale*=smoothstep(0.0,u_horizonFade,1.0-a_uv.y);
  vec3 disp = vec3(0.0);
  vec3 T = vec3(1.0, 0.0, 0.0);
  vec3 B = vec3(0.0, 0.0, 1.0);
  float crestAcc = 0.0;

  for (int i = 0; i < 4; i++) {
    vec4 w = u_gerstnerWaves[i];
    vec4 p = u_gerstnerParams[i];
    float wavelength = w.w;
    if (wavelength < 0.25 || w.z <= 0.0001 || p.x <= 0.0001) continue;

    vec2 dir = normalize(w.xy + vec2(1e-6, 0.0));
    float k = TWO_PI / wavelength;
    float speed = sqrt(GRAVITY / k) * p.y;
    float sEff = clamp(w.z, 0.0, 0.45) * p.x * shoreScale;
    float a = sEff / k;

    float phase = k * (dot(dir, pos.xz) - speed * u_waterTime) + p.z;
    float sinP = sin(phase);
    float cosP = cos(phase);

    disp.x += dir.x * a * cosP;
    disp.y += a * sinP;
    disp.z += dir.y * a * cosP;

    T.x -= dir.x * dir.x * sEff * sinP;
    T.y += dir.x * sEff * cosP;
    T.z -= dir.x * dir.y * sEff * sinP;

    B.x -= dir.x * dir.y * sEff * sinP;
    B.y += dir.y * sEff * cosP;
    B.z -= dir.y * dir.y * sEff * sinP;

    crestAcc += sEff * sinP;
  }

  pos += disp;

  v_worldPos = pos;
  v_worldNormal = normalize(cross(B, T));
  v_uv = a_uv;
  v_crest = clamp(crestAcc * 1.85, 0.0, 1.0);
  v_shoreFactor = shoreFactor;
  gl_Position = u_viewProjection * vec4(pos, 1.0);
}
`;
