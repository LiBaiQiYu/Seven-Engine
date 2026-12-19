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
layout(location = 13) in vec4 a_instEmissive;

uniform mat4 u_viewProjection;
uniform mat4 u_lightViewProjection;
uniform float u_shadowNormalBias;
uniform vec2 u_uvScale;
uniform vec2 u_uvOffset;
uniform int u_hasInstEmissive;

out vec3 v_worldPos;
out vec3 v_worldNormal;
out vec2 v_uv;
out vec2 v_uv1;
out vec4 v_worldTangent;
out vec4 v_shadowCoord;
out float v_localY;
out vec4 v_instanceColor;
out vec4 v_instanceEmissive;
${FOLIAGE_WIND_VERTEX_CHUNK}
// G007: exact inverse-transpose 3x3 normal matrix with identity fallback for singular matrices.
mat3 normalMatrixFromMat3(mat3 m) {
  vec3 c0 = cross(m[1], m[2]);
  vec3 c1 = cross(m[2], m[0]);
  vec3 c2 = cross(m[0], m[1]);
  float det = dot(m[0], c0);
  if (abs(det) <= 1e-12) return mat3(1.0);
  return mat3(c0, c1, c2) / det;
}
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
  v_instanceEmissive = u_hasInstEmissive == 1 ? a_instEmissive : vec4(0.0);

  // G007: exact inverse-transpose normal transform for non-uniform scale, shear, and mirror.
  vec3 wn = normalize(normalMatrixFromMat3(mat3(instModel)) * a_normal);
  v_worldNormal = wn;
  v_worldTangent = vec4(0.0, 0.0, 0.0, 1.0);
  v_uv = a_texcoord * u_uvScale + u_uvOffset;
  v_uv1 = a_texcoord;
  v_shadowCoord = u_lightViewProjection * vec4(worldPos.xyz + wn * u_shadowNormalBias, 1.0);
  gl_PointSize = 1.0;
  gl_Position = u_viewProjection * worldPos;
}
`;

export const INSTANCED_SHADOW_VERTEX_SHADER = `#version 300 es
precision highp float;

layout(location = 0) in vec3 a_position;
layout(location = 2) in vec2 a_texcoord;
layout(location = 7) in vec4 a_instCol0;
layout(location = 8) in vec4 a_instCol1;
layout(location = 9) in vec4 a_instCol2;
layout(location = 10) in vec4 a_instCol3;

uniform mat4 u_lightViewProjection;
uniform vec2 u_uvScale;
uniform vec2 u_uvOffset;
out vec3 v_worldPos;
out vec2 v_uv;
${FOLIAGE_WIND_VERTEX_CHUNK}
void main() {
  mat4 instModel = mat4(a_instCol0, a_instCol1, a_instCol2, a_instCol3);
  vec4 localPos = vec4(a_position, 1.0);
  vec4 worldPos = instModel * localPos;
  if (u_foliageWindEnabled == 1) {
    worldPos.xyz += computeFoliageWindOffset(localPos.xyz, worldPos.xyz, instModel[3].xyz);
  }
  v_worldPos = worldPos.xyz;
  v_uv = a_texcoord * u_uvScale + u_uvOffset;
  gl_PointSize = 1.0;
  gl_Position = u_lightViewProjection * worldPos;
}
`;
