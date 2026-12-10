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

  float shoreFactor = 1.0;
  float rippleY = 0.0;
  if (u_hasInteractionMap == 1) {
    vec2 iUv = (pos.xz - u_interactionBounds.xy) * u_interactionBounds.zw;
    if (iUv.x >= 0.0 && iUv.x <= 1.0 && iUv.y >= 0.0 && iUv.y <= 1.0) {
      vec4 inter = textureLod(u_interactionMap, iUv, 0.0);
      shoreFactor = inter.a;
      // Only high-energy breaking splashes/surges lift vertices; calm ripples stay crisp via normals (zero jelly bulge!)
      rippleY = max(0.0, inter.b - 0.32) * 0.16 * shoreFactor;
    }
  }

  float shoreScale = 1.0 - u_shoreWaveDamping * (1.0 - shoreFactor);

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
  pos.y += rippleY;

  v_worldPos = pos;
  v_worldNormal = normalize(cross(B, T));
  v_uv = a_uv;
  v_crest = clamp(crestAcc * 1.45, 0.0, 1.0);
  v_shoreFactor = shoreFactor;
  gl_Position = u_viewProjection * vec4(pos, 1.0);
}
`;
