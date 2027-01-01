import { FOLIAGE_WIND_VERTEX_CHUNK } from './foliage-wind-chunk';
import { SCENE_UBO_CHUNK } from './gl-scene-ubo';

/**
 * GLSL ES 3.00 Generic GPU Instanced Mesh Vertex Shaders (ADR-0026) + Bone-Palette VAT Skinning (ADR-0130):
 * - Paired with shared `PBR_FRAGMENT_SHADER` (`ure.pbr-instanced`) and `SHADOW_DEPTH_FRAGMENT_SHADER`
 *   (`ure.shadow-instanced`) so instanced batches inherit 100% of Triplanar, Stylized Gradient/Rim,
 *   Clearcoat, SSS, 32-Light UBO, 3-Cascade CSM, L2 SH GI, Foliage Wind & MRT features.
 * - Per-instance attributes (`divisor = 1`): `locations 7..10` = world `mat4`, `location 11` = linear RGBA tint,
 *   `location 13` = emissive tint, `location 14` = VAT animation `[row0, row1, blend, enabled]`.
 */

const VAT_SKIN_CHUNK = `
uniform int u_hasVatSkin;
uniform sampler2D u_vatTex;

mat4 sampleVatBoneRow(int bone, int row) {
  int base = bone * 3;
  vec4 r0 = texelFetch(u_vatTex, ivec2(base + 0, row), 0);
  vec4 r1 = texelFetch(u_vatTex, ivec2(base + 1, row), 0);
  vec4 r2 = texelFetch(u_vatTex, ivec2(base + 2, row), 0);
  return mat4(
    r0.x, r1.x, r2.x, 0.0,
    r0.y, r1.y, r2.y, 0.0,
    r0.z, r1.z, r2.z, 0.0,
    r0.w, r1.w, r2.w, 1.0
  );
}

mat4 computeVatSkin(vec4 joints, vec4 weights, vec4 anim) {
  if (u_hasVatSkin != 1 || anim.w <= 0.5) return mat4(1.0);
  int row0 = int(floor(anim.x + 0.5));
  int row1 = int(floor(anim.y + 0.5));
  float blend = clamp(anim.z, 0.0, 1.0);
  ivec4 j = ivec4(max(joints + 0.5, vec4(0.0)));
  mat4 m0 =
    weights.x * sampleVatBoneRow(j.x, row0) +
    weights.y * sampleVatBoneRow(j.y, row0) +
    weights.z * sampleVatBoneRow(j.z, row0) +
    weights.w * sampleVatBoneRow(j.w, row0);
  if (blend <= 0.001 || row0 == row1) return m0;
  mat4 m1 =
    weights.x * sampleVatBoneRow(j.x, row1) +
    weights.y * sampleVatBoneRow(j.y, row1) +
    weights.z * sampleVatBoneRow(j.z, row1) +
    weights.w * sampleVatBoneRow(j.w, row1);
  return m0 * (1.0 - blend) + m1 * blend;
}
`;

export const INSTANCED_MESH_VERTEX_SHADER = `#version 300 es
precision highp float;

${SCENE_UBO_CHUNK}
layout(location = 0) in vec3 a_position;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec2 a_texcoord;
layout(location = 5) in vec4 a_joints;
layout(location = 6) in vec4 a_weights;
layout(location = 7) in vec4 a_instCol0;
layout(location = 8) in vec4 a_instCol1;
layout(location = 9) in vec4 a_instCol2;
layout(location = 10) in vec4 a_instCol3;
layout(location = 11) in vec4 a_instColor;
layout(location = 13) in vec4 a_instEmissive;
layout(location = 14) in vec4 a_instAnim;

uniform mat4 u_lightViewProjection;
uniform vec2 u_uvScale;
uniform vec2 u_uvOffset;
uniform int u_hasInstEmissive;
uniform vec4 u_ext[8];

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
${VAT_SKIN_CHUNK}
/*__URE_EXT_VS_HEADER__*/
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
  if (u_hasVatSkin == 1 && a_instAnim.w > 0.5) {
    instModel = instModel * computeVatSkin(a_joints, a_weights, a_instAnim);
  }
  vec4 localPos = vec4(a_position, 1.0);
  vec3 localNorm = a_normal;
  vec4 worldPos = instModel * localPos;
  if (u_foliageWindEnabled == 1) {
    worldPos.xyz += computeFoliageWindOffset(localPos.xyz, worldPos.xyz, instModel[3].xyz);
  }
  /*__URE_EXT_VS_HOOK__*/
  v_worldPos = worldPos.xyz;
  v_localY = localPos.y;
  v_instanceColor = a_instColor;
  v_instanceEmissive = u_hasInstEmissive == 1 ? a_instEmissive : vec4(0.0);

  // G007: exact inverse-transpose normal transform for non-uniform scale, shear, and mirror.
  vec3 wn = normalize(normalMatrixFromMat3(mat3(instModel)) * a_normal);
  wn = normalize(normalMatrixFromMat3(mat3(instModel)) * localNorm);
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

${SCENE_UBO_CHUNK}
layout(location = 0) in vec3 a_position;
layout(location = 2) in vec2 a_texcoord;
layout(location = 5) in vec4 a_joints;
layout(location = 6) in vec4 a_weights;
layout(location = 7) in vec4 a_instCol0;
layout(location = 8) in vec4 a_instCol1;
layout(location = 9) in vec4 a_instCol2;
layout(location = 10) in vec4 a_instCol3;
layout(location = 14) in vec4 a_instAnim;

uniform mat4 u_lightViewProjection;
uniform vec2 u_uvScale;
uniform vec2 u_uvOffset;
out vec3 v_worldPos;
out vec2 v_uv;
${FOLIAGE_WIND_VERTEX_CHUNK}
${VAT_SKIN_CHUNK}
void main() {
  mat4 instModel = mat4(a_instCol0, a_instCol1, a_instCol2, a_instCol3);
  vec4 localPos = vec4(a_position, 1.0);
  if (u_hasVatSkin == 1 && a_instAnim.w > 0.5) {
    localPos = computeVatSkin(a_joints, a_weights, a_instAnim) * localPos;
  }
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
