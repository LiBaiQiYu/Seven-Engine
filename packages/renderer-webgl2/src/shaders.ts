import {
  NORMAL_PERTURB_CHUNK,
  OUTPUT_ENCODING_CHUNK,
  PBR_BRDF_CHUNK,
  SHADOW_SAMPLING_CHUNK,
} from './shader-chunks';

/**
 * Built-in GLSL ES 3.00 shaders for Forward Rendering (WebGL2 Backend):
 * - `SHARED_VERTEX_SHADER` (mesh transform + normal + shadow-space projection)
 * - `UNLIT_FRAGMENT_SHADER`
 * - `LIT_BASIC_FRAGMENT_SHADER` (Blinn-Phong + directional shadow)
 * - `PBR_FRAGMENT_SHADER` (Cook-Torrance Metallic-Roughness + Normal Map + 4 Point Lights + PCF Shadows + Analytic IBL)
 * - `SHADOW_DEPTH_VERTEX_SHADER` / `SHADOW_DEPTH_FRAGMENT_SHADER`
 * - `POSTPROCESS_VERTEX_SHADER` / `POSTPROCESS_FRAGMENT_SHADER` (fullscreen triangle, Tone Mapping + Color Grading + Vignette)
 */

export const SHARED_VERTEX_SHADER = `#version 300 es
precision highp float;

#define MAX_SKIN_JOINTS 48

layout(location = 0) in vec3 a_position;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec2 a_texcoord;
layout(location = 5) in vec4 a_joints;
layout(location = 6) in vec4 a_weights;

uniform mat4 u_model;
uniform mat4 u_viewProjection;
uniform mat3 u_normalMatrix;
uniform mat4 u_lightViewProjection;
uniform float u_shadowNormalBias;
uniform vec2 u_uvScale;
uniform vec2 u_uvOffset;
uniform int u_skinningEnabled;
uniform mat4 u_jointMatrices[MAX_SKIN_JOINTS];

out vec3 v_worldPos;
out vec3 v_worldNormal;
out vec2 v_uv;
out vec4 v_shadowCoord;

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
  v_worldPos = worldPos.xyz;
  vec3 wn = normalize(u_normalMatrix * localNorm);
  v_worldNormal = wn;
  v_uv = a_texcoord * u_uvScale + u_uvOffset;
  v_shadowCoord = u_lightViewProjection * vec4(worldPos.xyz + wn * u_shadowNormalBias, 1.0);
  gl_Position = u_viewProjection * worldPos;
}
`;

export const UNLIT_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec3 v_worldPos;
in vec3 v_worldNormal;
in vec2 v_uv;
in vec4 v_shadowCoord;

uniform vec4 u_baseColor;
uniform vec3 u_emissive;
uniform float u_alphaCutoff;
uniform int u_hasBaseColorMap;
uniform sampler2D u_baseColorMap;
uniform int u_hasEmissiveMap;
uniform sampler2D u_emissiveMap;
uniform int u_applyOutputEncoding;
uniform int u_toneMappingMode;
uniform float u_exposure;
uniform float u_gamma;

out vec4 outColor;
${OUTPUT_ENCODING_CHUNK}
void main() {
  vec4 texColor = u_hasBaseColorMap == 1 ? texture(u_baseColorMap, v_uv) : vec4(1.0);
  vec3 texLinear = u_hasBaseColorMap == 1 ? pow(texColor.rgb, vec3(2.2)) : vec3(1.0);
  vec4 color = vec4(u_baseColor.rgb * texLinear, u_baseColor.a * texColor.a);
  if (u_alphaCutoff > 0.0 && color.a < u_alphaCutoff) {
    discard;
  }
  vec3 emissiveTex = u_hasEmissiveMap == 1 ? pow(texture(u_emissiveMap, v_uv).rgb, vec3(2.2)) : vec3(1.0);
  vec3 finalRgb = color.rgb + u_emissive * emissiveTex;
  if (u_applyOutputEncoding == 1) {
    finalRgb = applyToneMappingAndGamma(finalRgb, u_toneMappingMode, u_exposure, u_gamma);
  }
  outColor = vec4(finalRgb, color.a);
}
`;

export const LIT_BASIC_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec3 v_worldPos;
in vec3 v_worldNormal;
in vec2 v_uv;
in vec4 v_shadowCoord;

uniform vec4 u_baseColor;
uniform vec3 u_emissive;
uniform float u_alphaCutoff;
uniform float u_specularStrength;
uniform float u_shininess;
uniform int u_hasBaseColorMap;
uniform sampler2D u_baseColorMap;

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

out vec4 outColor;
${SHADOW_SAMPLING_CHUNK}
${OUTPUT_ENCODING_CHUNK}
void main() {
  vec4 texColor = u_hasBaseColorMap == 1 ? texture(u_baseColorMap, v_uv) : vec4(1.0);
  vec3 texLinear = u_hasBaseColorMap == 1 ? pow(texColor.rgb, vec3(2.2)) : vec3(1.0);
  vec4 albedo = vec4(u_baseColor.rgb * texLinear, u_baseColor.a * texColor.a);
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

  vec3 linearColor = ambient + diffuse + specular + u_emissive;
  if (u_applyOutputEncoding == 1) {
    linearColor = applyToneMappingAndGamma(linearColor, u_toneMappingMode, u_exposure, u_gamma);
  }
  outColor = vec4(linearColor, albedo.a);
}
`;

export const PBR_FRAGMENT_SHADER = `#version 300 es
precision highp float;

#define MAX_POINT_LIGHTS 4

in vec3 v_worldPos;
in vec3 v_worldNormal;
in vec2 v_uv;
in vec4 v_shadowCoord;

uniform vec4 u_baseColor;
uniform vec3 u_emissive;
uniform float u_alphaCutoff;
uniform float u_metallic;
uniform float u_roughness;
uniform float u_normalScale;
uniform float u_occlusionStrength;

uniform int u_hasBaseColorMap;
uniform sampler2D u_baseColorMap;
uniform int u_hasNormalMap;
uniform sampler2D u_normalMap;
uniform int u_hasMetallicRoughnessMap;
uniform sampler2D u_metallicRoughnessMap;
uniform int u_hasOcclusionMap;
uniform sampler2D u_occlusionMap;
uniform int u_hasEmissiveMap;
uniform sampler2D u_emissiveMap;

uniform vec3 u_cameraPos;
uniform vec3 u_ambientSky;
uniform vec3 u_ambientGround;
uniform float u_ambientIntensity;
uniform float u_iblIntensity;
uniform vec3 u_sunDir;
uniform vec3 u_sunColor;
uniform float u_sunIntensity;

uniform int u_pointLightCount;
uniform vec3 u_pointLightPos[MAX_POINT_LIGHTS];
uniform vec3 u_pointLightColor[MAX_POINT_LIGHTS];
uniform float u_pointLightIntensity[MAX_POINT_LIGHTS];
uniform float u_pointLightRange[MAX_POINT_LIGHTS];

uniform int u_shadowEnabled;
uniform float u_shadowBias;
uniform int u_shadowPcf;
uniform sampler2D u_shadowMap;

uniform int u_applyOutputEncoding;
uniform int u_toneMappingMode;
uniform float u_exposure;
uniform float u_gamma;
uniform int u_debugViewMode;
uniform float u_cameraFar;

out vec4 outColor;
${NORMAL_PERTURB_CHUNK}
${SHADOW_SAMPLING_CHUNK}
${PBR_BRDF_CHUNK}
${OUTPUT_ENCODING_CHUNK}
void main() {
  vec4 texColor = u_hasBaseColorMap == 1 ? texture(u_baseColorMap, v_uv) : vec4(1.0);
  vec3 texLinear = u_hasBaseColorMap == 1 ? pow(texColor.rgb, vec3(2.2)) : vec3(1.0);
  vec4 albedo = vec4(u_baseColor.rgb * texLinear, u_baseColor.a * texColor.a);
  if (u_alphaCutoff > 0.0 && albedo.a < u_alphaCutoff) {
    discard;
  }

  vec3 N = normalize(v_worldNormal);
  if (!gl_FrontFacing) N = -N;
  if (u_hasNormalMap == 1) {
    vec3 mapN = texture(u_normalMap, v_uv).xyz;
    N = perturbNormal(N, v_worldPos, v_uv, mapN, u_normalScale);
  }
  if (u_debugViewMode == 1) {
    outColor = vec4(N * 0.5 + 0.5, albedo.a);
    return;
  }
  if (u_debugViewMode == 2) {
    float linD = clamp(length(u_cameraPos - v_worldPos) / max(u_cameraFar, 1.0), 0.0, 1.0);
    float vis = 1.0 - clamp(log(1.0 + linD * 24.0) / log(25.0), 0.0, 1.0);
    outColor = vec4(vec3(vis), albedo.a);
    return;
  }

  float metallic = u_metallic;
  float roughness = u_roughness;
  if (u_hasMetallicRoughnessMap == 1) {
    vec4 mr = texture(u_metallicRoughnessMap, v_uv);
    roughness *= mr.g;
    metallic *= mr.b;
  }
  metallic = clamp(metallic, 0.0, 1.0);
  roughness = clamp(roughness, 0.04, 1.0);

  float ao = 1.0;
  if (u_hasOcclusionMap == 1) {
    ao = mix(1.0, texture(u_occlusionMap, v_uv).r, u_occlusionStrength);
  }

  vec3 V = normalize(u_cameraPos - v_worldPos);
  vec3 F0 = mix(vec3(0.04), albedo.rgb, metallic);

  vec3 sunL = normalize(u_sunDir);
  float sunNdotL = max(dot(N, sunL), 0.0);
  float shadow = u_shadowEnabled == 1
    ? sampleDirectionalShadow(u_shadowMap, v_shadowCoord, u_shadowBias, sunNdotL, u_shadowPcf)
    : 1.0;

  vec3 Lo = evaluateDirectPbr(
    N,
    V,
    sunL,
    u_sunColor * (u_sunIntensity * shadow),
    albedo.rgb,
    metallic,
    roughness,
    F0
  );

  for (int i = 0; i < MAX_POINT_LIGHTS; i++) {
    if (i >= u_pointLightCount) break;
    vec3 toLight = u_pointLightPos[i] - v_worldPos;
    float distSq = dot(toLight, toLight);
    float dist = sqrt(max(distSq, 0.0001));
    float range = max(u_pointLightRange[i], 0.001);
    if (dist < range) {
      float ratio = dist / range;
      float r2 = ratio * ratio;
      float window = clamp(1.0 - r2 * r2, 0.0, 1.0);
      float atten = (window * window) / (distSq + 1.0);
      vec3 radiance = u_pointLightColor[i] * (u_pointLightIntensity[i] * atten);
      Lo += evaluateDirectPbr(N, V, toLight / dist, radiance, albedo.rgb, metallic, roughness, F0);
    }
  }

  vec3 ambient = evaluateAnalyticIbl(
    N,
    V,
    sunL,
    u_sunColor,
    u_ambientSky,
    u_ambientGround,
    u_ambientIntensity,
    u_iblIntensity,
    albedo.rgb,
    metallic,
    roughness,
    F0,
    ao
  );

  vec3 emissiveTex = u_hasEmissiveMap == 1 ? pow(texture(u_emissiveMap, v_uv).rgb, vec3(2.2)) : vec3(1.0);
  vec3 color = ambient + Lo + u_emissive * emissiveTex;

  if (u_applyOutputEncoding == 1) {
    color = applyToneMappingAndGamma(color, u_toneMappingMode, u_exposure, u_gamma);
  }
  outColor = vec4(color, albedo.a);
}
`;
