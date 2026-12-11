import { FOLIAGE_WIND_VERTEX_CHUNK } from './foliage-wind-chunk';

/**
 * GLSL ES 3.00 Generic GPU Instanced Mesh Vertex Shaders (ADR-0026):
 * - Paired with shared `PBR_FRAGMENT_SHADER` (`ure.pbr-instanced`) and `SHADOW_DEPTH_FRAGMENT_SHADER`
 *   (`ure.shadow-instanced`) so instanced batches inherit 100% of Triplanar, Stylized Gradient/Rim,
 *   Clearcoat, SSS, 32-Light UBO, 3-Cascade CSM, L2 SH GI, Foliage Wind & MRT features.
 * - Per-instance attributes (`divisor = 1`): `locations 7..10` = world `mat4`, `location 11` = linear RGBA tint.
 */

export const INSTANCED_MESH_VERTEX_SHADER = `#version 300 es
precision highp float;

layout(location = 0) in vec3 a_position;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec2 a_texcoord;
layout(location = 7) in vec4 a_instCol0;
layout(location = 8) in vec4 a_instCol1;
layout(location = 9) in vec4 a_instCol2;
layout(location = 10) in vec4 a_instCol3;
layout(location = 11) in vec4 a_instColor;

uniform mat4 u_viewProjection;
uniform mat4 u_lightViewProjection;
uniform float u_shadowNormalBias;
uniform vec2 u_uvScale;
uniform vec2 u_uvOffset;

out vec3 v_worldPos;
out vec3 v_worldNormal;
out vec2 v_uv;
out vec4 v_shadowCoord;
out float v_localY;
out vec4 v_instanceColor;
${FOLIAGE_WIND_VERTEX_CHUNK}
void main() {
  mat4 instModel = mat4(a_instCol0, a_instCol1, a_instCol2, a_instCol3);
  vec4 localPos = vec4(a_position, 1.0);
  vec4 worldPos = instModel * localPos;
  if (u_foliageWindEnabled == 1) {
    worldPos.xyz += computeFoliageWindOffset(localPos.xyz, worldPos.xyz, instModel[3].xyz);
  }
  v_worldPos = worldPos.xyz;
  v_localY = localPos.y;
  v_instanceColor = a_instColor;

  // Exact non-uniform scale inverse-transpose normal transform without determinant NaN risk
  mat3 m3 = mat3(instModel);
  vec3 scaleSq = vec3(dot(m3[0], m3[0]), dot(m3[1], m3[1]), dot(m3[2], m3[2]));
  vec3 wn = normalize(m3 * (a_normal / max(scaleSq, vec3(1e-6))));
  v_worldNormal = wn;
  v_uv = a_texcoord * u_uvScale + u_uvOffset;
  v_shadowCoord = u_lightViewProjection * vec4(worldPos.xyz + wn * u_shadowNormalBias, 1.0);
  gl_Position = u_viewProjection * worldPos;
}
`;

export const INSTANCED_SHADOW_VERTEX_SHADER = `#version 300 es
precision highp float;

layout(location = 0) in vec3 a_position;
layout(location = 7) in vec4 a_instCol0;
layout(location = 8) in vec4 a_instCol1;
layout(location = 9) in vec4 a_instCol2;
layout(location = 10) in vec4 a_instCol3;

uniform mat4 u_lightViewProjection;
out vec3 v_worldPos;
${FOLIAGE_WIND_VERTEX_CHUNK}
void main() {
  mat4 instModel = mat4(a_instCol0, a_instCol1, a_instCol2, a_instCol3);
  vec4 localPos = vec4(a_position, 1.0);
  vec4 worldPos = instModel * localPos;
  if (u_foliageWindEnabled == 1) {
    worldPos.xyz += computeFoliageWindOffset(localPos.xyz, worldPos.xyz, instModel[3].xyz);
  }
  v_worldPos = worldPos.xyz;
  gl_Position = u_lightViewProjection * worldPos;
}
`;
