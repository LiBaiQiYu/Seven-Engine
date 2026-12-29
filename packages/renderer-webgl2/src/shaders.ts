import { FOLIAGE_WIND_VERTEX_CHUNK } from './foliage-wind-chunk';
import { SKINNING_UBO_CHUNK } from './gl-skinning-ubo';
import { CLIPPING_PLANES_CHUNK } from './gl-clipping';
import {
  OCT_NORMAL_CHUNK,
  OUTPUT_ENCODING_CHUNK,
  SHADOW_SAMPLING_CHUNK,
  WORLD_OVERLAY_CHUNK,
} from './shader-chunks';
export { PBR_FRAGMENT_SHADER } from './pbr-shader';

/**
 * Built-in GLSL ES 3.00 shaders for Forward Rendering (WebGL2 Backend):
 * - `SHARED_VERTEX_SHADER` (mesh transform + normal + shadow-space projection + GPU skinning)
 * - `UNLIT_FRAGMENT_SHADER` (MRT-compatible)
 * - `LIT_BASIC_FRAGMENT_SHADER` (Blinn-Phong + directional shadow + MRT surface output)
 * - Re-exports `PBR_FRAGMENT_SHADER` from `./pbr-shader`.
 */

export const SHARED_VERTEX_SHADER = `#version 300 es
precision highp float;

${SKINNING_UBO_CHUNK}

layout(location = 0) in vec3 a_position;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec2 a_texcoord;
layout(location = 3) in vec4 a_tangent;
layout(location = 4) in vec4 a_color;
layout(location = 5) in vec4 a_joints;
layout(location = 6) in vec4 a_weights;
layout(location = 12) in vec2 a_texcoord1;

uniform mat4 u_model;
uniform mat4 u_viewProjection;
uniform mat3 u_normalMatrix;
uniform mat4 u_lightViewProjection;
uniform float u_shadowNormalBias;
uniform vec2 u_uvScale;
uniform vec2 u_uvOffset;
uniform int u_hasVertexColor;
uniform int u_skinningEnabled;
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
/*__URE_EXT_VS_HEADER__*/
void main() {
  vec4 localPos = vec4(a_position, 1.0);
  vec3 localNorm = a_normal;
  if (u_skinningEnabled == 1) {
    ivec4 j = clamp(ivec4(a_joints + 0.5), ivec4(0), ivec4(MAX_SKIN_JOINTS - 1));
    mat4 skinMat =
      a_weights.x * u_jointMatrices[j.x] +
      a_weights.y * u_jointMatrices[j.y] +
      a_weights.z * u_jointMatrices[j.z] +
      a_weights.w * u_jointMatrices[j.w];
    localPos = skinMat * localPos;
    localNorm = mat3(skinMat) * localNorm;
  }

  vec4 worldPos = u_model * localPos;
  if (u_foliageWindEnabled == 1) {
    worldPos.xyz += computeFoliageWindOffset(localPos.xyz, worldPos.xyz, u_model[3].xyz);
  }
  /*__URE_EXT_VS_HOOK__*/
  v_worldPos = worldPos.xyz;
  v_localY = localPos.y;
  v_instanceColor = u_hasVertexColor == 1 ? a_color : vec4(1.0);
  v_instanceEmissive = vec4(0.0);
  vec3 wn = normalize(u_normalMatrix * localNorm);
  v_worldNormal = wn;
  vec3 rawT = mat3(u_model) * a_tangent.xyz;
  v_worldTangent = vec4(dot(rawT, rawT) > 1e-8 ? normalize(rawT) : vec3(0.0), a_tangent.w);
  v_uv = a_texcoord * u_uvScale + u_uvOffset;
  v_uv1 = a_texcoord1;
  v_shadowCoord = u_lightViewProjection * vec4(worldPos.xyz + wn * u_shadowNormalBias, 1.0);
  gl_PointSize = 1.0;
  gl_Position = u_viewProjection * worldPos;
}
`;

export const UNLIT_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec3 v_worldPos;
in vec3 v_worldNormal;
in vec2 v_uv;
in vec4 v_shadowCoord;
in float v_localY;
in vec4 v_instanceColor;

uniform vec4 u_baseColor;
uniform vec3 u_emissive;
uniform vec3 u_cameraPos;
uniform vec4 u_ext[8];
uniform float u_alphaCutoff;
uniform int u_hasBaseColorMap;
uniform sampler2D u_baseColorMap;
uniform int u_hasAlphaMap;
uniform sampler2D u_alphaMap;
uniform int u_useVertexAlpha;
uniform int u_hasEmissiveMap;
uniform sampler2D u_emissiveMap;
uniform int u_applyOutputEncoding;
uniform int u_toneMappingMode;
uniform float u_exposure;
uniform float u_gamma;

layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outSurface;
${OUTPUT_ENCODING_CHUNK}
${CLIPPING_PLANES_CHUNK}
/*__URE_EXT_FS_HEADER__*/
void main() {
  if (isClippedByPlanes(v_worldPos)) discard;
  vec4 texColor = u_hasBaseColorMap == 1 ? texture(u_baseColorMap, v_uv) : vec4(1.0);
  vec3 texLinear = u_hasBaseColorMap == 1 ? srgbToLinear(texColor.rgb) : vec3(1.0);
  vec4 color = vec4(u_baseColor.rgb * texLinear, u_baseColor.a * texColor.a);
  if (u_hasAlphaMap == 1) color.a *= texture(u_alphaMap, v_uv).g;
  if (u_useVertexAlpha == 1) color.a *= v_instanceColor.a;
  if (u_alphaCutoff > 0.0 && color.a < u_alphaCutoff) {
    discard;
  }
  vec3 emissiveTex = u_hasEmissiveMap == 1 ? pow(texture(u_emissiveMap, v_uv).rgb, vec3(2.2)) : vec3(1.0);
  vec3 extEmissive = u_emissive * emissiveTex;
  /*__URE_EXT_FS_HOOK__*/
  vec3 finalRgb = color.rgb + extEmissive;
  if (u_applyOutputEncoding == 1) {
    finalRgb = applyToneMappingAndGamma(finalRgb, u_toneMappingMode, u_exposure, u_gamma);
  }
  outColor = vec4(finalRgb, color.a);
  outSurface = vec4(0.5, 0.5, 1.0, 0.0);
}
`;

export const LIT_BASIC_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec3 v_worldPos;
in vec3 v_worldNormal;
in vec2 v_uv;
in vec4 v_shadowCoord;
in vec4 v_instanceColor;

uniform vec4 u_baseColor;
uniform vec3 u_emissive;
uniform float u_alphaCutoff;
uniform float u_specularStrength;
uniform float u_shininess;
uniform int u_hasBaseColorMap;
uniform sampler2D u_baseColorMap;
uniform int u_hasAlphaMap;
uniform sampler2D u_alphaMap;
uniform int u_useVertexAlpha;

uniform vec3 u_cameraPos;
uniform vec3 u_ambientSky;
uniform vec3 u_ambientGround;
uniform float u_ambientIntensity;
uniform vec3 u_sunDir;
uniform vec3 u_sunColor;
uniform float u_sunIntensity;

uniform int u_shadowEnabled;
uniform float u_shadowBias;
uniform int u_shadowPcf;
uniform sampler2D u_shadowMap;

uniform int u_applyOutputEncoding;
uniform int u_toneMappingMode;
uniform float u_exposure;
uniform float u_gamma;

layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outSurface;
${OCT_NORMAL_CHUNK}
${SHADOW_SAMPLING_CHUNK}
${WORLD_OVERLAY_CHUNK}
${OUTPUT_ENCODING_CHUNK}
${CLIPPING_PLANES_CHUNK}
void main() {
  if (isClippedByPlanes(v_worldPos)) discard;
  vec4 texColor = u_hasBaseColorMap == 1 ? texture(u_baseColorMap, v_uv) : vec4(1.0);
  vec3 texLinear = u_hasBaseColorMap == 1 ? srgbToLinear(texColor.rgb) : vec3(1.0);
  vec4 albedo = vec4(u_baseColor.rgb * texLinear, u_baseColor.a * texColor.a);
  if (u_hasAlphaMap == 1) albedo.a *= texture(u_alphaMap, v_uv).g;
  if (u_useVertexAlpha == 1) albedo.a *= v_instanceColor.a;
  if (u_alphaCutoff > 0.0 && albedo.a < u_alphaCutoff) {
    discard;
  }

  vec3 N = normalize(v_worldNormal);
  if (!gl_FrontFacing) N = -N;
  vec3 L = normalize(u_sunDir);
  vec3 V = normalize(u_cameraPos - v_worldPos);
  vec3 H = normalize(L + V);

  float hemiFactor = N.y * 0.5 + 0.5;
  vec3 ambient = mix(u_ambientGround, u_ambientSky, hemiFactor) * u_ambientIntensity * albedo.rgb;

  float ndotl = max(dot(N, L), 0.0);
  float shadow = u_shadowEnabled == 1
    ? sampleDirectionalShadow(u_shadowMap, v_shadowCoord, u_shadowBias, ndotl, u_shadowPcf)
    : 1.0;

  vec3 diffuse = albedo.rgb * u_sunColor * (ndotl * u_sunIntensity * shadow);
  float specFactor = ndotl > 0.0 ? pow(max(dot(N, H), 0.0), max(u_shininess, 1.0)) : 0.0;
  vec3 specular = u_sunColor * (specFactor * u_specularStrength * u_sunIntensity * shadow);

  vec3 linearColor = applyWorldOverlay(ambient + diffuse + specular + u_emissive, v_worldPos);
  if (u_applyOutputEncoding == 1) {
    linearColor = applyToneMappingAndGamma(linearColor, u_toneMappingMode, u_exposure, u_gamma);
  }
  outColor = vec4(linearColor, albedo.a);
  outSurface = vec4(encodeOctNormal(N), 0.65, 0.06);
}
`;
