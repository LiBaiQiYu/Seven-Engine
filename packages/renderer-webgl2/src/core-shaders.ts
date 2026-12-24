/**
 * Minimal GLSL ES 3.00 core shaders for `WebGL2CoreBackend` (ADR-0091).
 * Matches G001-G009 verified PBR, PCF shadow, tone mapping, and IEC 61966-2-1 sRGB math
 * with zero terrain, water, sky, singularity, or optional post-FX dependencies.
 */

export const CORE_VERTEX_SHADER = `#version 300 es
precision highp float;
layout(location = 0) in vec3 a_position;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec2 a_uv;

uniform mat4 u_model;
uniform mat3 u_normalMatrix;
uniform mat4 u_viewProj;
uniform mat4 u_lightViewProj;
uniform float u_shadowNormalBias;
uniform vec4 u_uvTransform;

out vec3 v_worldPos;
out vec3 v_worldNormal;
out vec2 v_uv;
out vec4 v_shadowCoord;

void main() {
  vec4 worldPos = u_model * vec4(a_position, 1.0);
  v_worldPos = worldPos.xyz;
  v_worldNormal = normalize(u_normalMatrix * a_normal);
  v_uv = a_uv * u_uvTransform.xy + u_uvTransform.zw;
  v_shadowCoord = u_lightViewProj * vec4(worldPos.xyz + v_worldNormal * u_shadowNormalBias, 1.0);
  gl_Position = u_viewProj * worldPos;
  gl_PointSize = 4.0;
}
`;

export const CORE_UNLIT_FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform vec4 u_baseColor;
uniform float u_alphaCutoff;
uniform int u_hasBaseColorMap;
uniform sampler2D u_baseColorMap;
uniform int u_applyOutputEncoding;
uniform int u_toneMappingMode;
uniform float u_exposure;
uniform float u_gamma;
out vec4 outColor;

vec3 linearToSrgb(vec3 c) {
  vec3 x = clamp(c, 0.0, 1.0);
  vec3 lo = x * 12.92;
  vec3 hi = 1.055 * pow(max(x, vec3(0.0031308)), vec3(1.0 / 2.4)) - 0.055;
  return mix(lo, hi, greaterThan(x, vec3(0.0031308)));
}
vec3 srgbToLinear(vec3 s) {
  vec3 x = clamp(s, 0.0, 1.0);
  vec3 lo = x / 12.92;
  vec3 hi = pow(max((x + 0.055) / 1.055, vec3(0.0)), vec3(2.4));
  return mix(lo, hi, greaterThan(x, vec3(0.04045)));
}
vec3 toneMapReinhard(vec3 x) { vec3 c = max(x, vec3(0.0)); return c / (c + vec3(1.0)); }
vec3 toneMapAces(vec3 x) {
  vec3 v = min(max(x, vec3(0.0)), vec3(65504.0));
  return clamp((v * (2.51 * v + 0.03)) / (v * (2.43 * v + 0.59) + 0.14), 0.0, 1.0);
}
void main() {
  vec4 albedo = u_baseColor;
  if (u_hasBaseColorMap == 1) {
    vec4 t = texture(u_baseColorMap, v_uv);
    albedo.rgb *= srgbToLinear(t.rgb);
    albedo.a *= t.a;
  }
  if (u_alphaCutoff > 0.0 && albedo.a < u_alphaCutoff) discard;
  vec3 color = albedo.rgb;
  if (u_applyOutputEncoding == 1) {
    vec3 e = max(color * u_exposure, vec3(0.0));
    vec3 m = u_toneMappingMode == 1 ? toneMapReinhard(e) : (u_toneMappingMode == 2 ? toneMapAces(e) : e);
    color = abs(u_gamma - 2.2) < 0.01 ? linearToSrgb(m) : pow(clamp(m, 0.0, 1.0), vec3(1.0 / max(u_gamma, 0.1)));
  }
  outColor = vec4(color, albedo.a);
}
`;

export const CORE_PBR_FRAGMENT_SHADER = `#version 300 es
precision highp float;
const float PI = 3.14159265359;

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

uniform int u_shadowEnabled;
uniform float u_shadowBias;
uniform int u_shadowPcf;
uniform sampler2D u_shadowMap;

uniform int u_hasEnvMap;
uniform samplerCube u_envMap;
uniform sampler2D u_brdfLut;
uniform float u_envMaxMip;
uniform float u_envRotation;
uniform int u_envMultiScatter;
uniform int u_hasIrradianceSh;
uniform vec3 u_irradianceSh[9];

uniform int u_applyOutputEncoding;
uniform int u_toneMappingMode;
uniform float u_exposure;
uniform float u_gamma;

out vec4 outColor;

vec3 linearToSrgb(vec3 c) {
  vec3 x = clamp(c, 0.0, 1.0);
  vec3 lo = x * 12.92;
  vec3 hi = 1.055 * pow(max(x, vec3(0.0031308)), vec3(1.0 / 2.4)) - 0.055;
  return mix(lo, hi, greaterThan(x, vec3(0.0031308)));
}
vec3 srgbToLinear(vec3 s) {
  vec3 x = clamp(s, 0.0, 1.0);
  vec3 lo = x / 12.92;
  vec3 hi = pow(max((x + 0.055) / 1.055, vec3(0.0)), vec3(2.4));
  return mix(lo, hi, greaterThan(x, vec3(0.04045)));
}
vec3 toneMapReinhard(vec3 x) { vec3 c = max(x, vec3(0.0)); return c / (c + vec3(1.0)); }
vec3 toneMapAces(vec3 x) {
  vec3 v = min(max(x, vec3(0.0)), vec3(65504.0));
  return clamp((v * (2.51 * v + 0.03)) / (v * (2.43 * v + 0.59) + 0.14), 0.0, 1.0);
}
vec3 perturbNormal(vec3 N, vec3 wp, vec2 uv, vec3 mapN, float scale) {
  vec3 dp1 = dFdx(wp), dp2 = dFdy(wp);
  vec2 duv1 = dFdx(uv), duv2 = dFdy(uv);
  float sp = max(max(abs(dp1.x), max(abs(dp1.y), abs(dp1.z))), max(abs(dp2.x), max(abs(dp2.y), abs(dp2.z))));
  float su = max(max(abs(duv1.x), abs(duv1.y)), max(abs(duv2.x), abs(duv2.y)));
  if (sp <= 1e-18 || su <= 1e-18) return N;
  vec3 ndp1 = dp1 / sp, ndp2 = dp2 / sp;
  vec2 nduv1 = duv1 / su, nduv2 = duv2 / su;
  vec3 dp2p = cross(ndp2, N), dp1p = cross(N, ndp1);
  vec3 T = dp2p * nduv1.x + dp1p * nduv2.x;
  vec3 B = dp2p * nduv1.y + dp1p * nduv2.y;
  float maxLen = max(dot(T, T), dot(B, B));
  if (maxLen < 1e-6) return N;
  float invmax = inversesqrt(maxLen);
  vec3 n = mapN * 2.0 - 1.0;
  n.xy *= scale;
  return normalize(mat3(T * invmax, B * invmax, N) * n);
}
float specularAlphaFloor(vec3 n) {
  vec3 dx = dFdx(n), dy = dFdy(n);
  return sqrt(min((dot(dx, dx) + dot(dy, dy)) / 6.0, 0.01));
}
float filterDirectRoughness(float r, float floorA) {
  float a = r * r;
  float d = max(2.0 * floorA - a, 0.0);
  return sqrt(a + d * d / max(4.0 * floorA, a));
}
float distributionGGX(float NdotH, float r) {
  float a = r * r; float a2 = a * a;
  float x = clamp(NdotH, 0.0, 1.0);
  float denom = (1.0 - x) * (1.0 + x) + a2 * x * x;
  return a2 / (PI * denom * denom);
}
float visibilitySmithGGX(float NdotV, float NdotL, float r) {
  float a = r * r; float a2 = a * a;
  float gv = NdotL * sqrt(NdotV * NdotV + a2 * (1.0 - NdotV) * (1.0 + NdotV));
  float gl = NdotV * sqrt(NdotL * NdotL + a2 * (1.0 - NdotL) * (1.0 + NdotL));
  return 0.5 / max(gv + gl, 1e-7);
}
vec3 fresnelSchlick(float c, vec3 F0) {
  float t = clamp(1.0 - c, 0.0, 1.0); float t2 = t * t;
  return F0 + (1.0 - F0) * (t2 * t2 * t);
}
vec3 fresnelSchlickRoughness(float c, vec3 F0, float r) {
  float t = clamp(1.0 - c, 0.0, 1.0); float t2 = t * t;
  return F0 + (max(vec3(1.0 - r), F0) - F0) * (t2 * t2 * t);
}
vec3 rotateEnvY(vec3 v, float a) {
  float c = cos(a), s = sin(a);
  return vec3(c * v.x + s * v.z, v.y, -s * v.x + c * v.z);
}
vec3 specularDominantDir(vec3 n, vec3 r, float rough) {
  float s = clamp(1.0 - rough, 0.0, 1.0);
  return normalize(mix(n, r, s * (sqrt(s) + rough)));
}
vec3 evalIrradianceSh(vec3 n) {
  vec3 c = u_irradianceSh[0] * 0.28209479
    + u_irradianceSh[1] * (0.48860251 * n.y)
    + u_irradianceSh[2] * (0.48860251 * n.z)
    + u_irradianceSh[3] * (0.48860251 * n.x)
    + u_irradianceSh[4] * (1.09254843 * n.x * n.y)
    + u_irradianceSh[5] * (1.09254843 * n.y * n.z)
    + u_irradianceSh[6] * (0.31539157 * (3.0 * n.z * n.z - 1.0))
    + u_irradianceSh[7] * (1.09254843 * n.x * n.z)
    + u_irradianceSh[8] * (0.54627422 * (n.x * n.x - n.y * n.y));
  return max(c, vec3(0.0));
}
float sampleShadow(sampler2D sm, vec4 sc, float bias, float ndotl, int pcf) {
  vec3 proj = sc.xyz / max(sc.w, 0.0001) * 0.5 + 0.5;
  if (proj.x <= 0.001 || proj.x >= 0.999 || proj.y <= 0.001 || proj.y >= 0.999 || proj.z <= 0.0 || proj.z >= 1.0) return 1.0;
  float sb = max(bias * (1.0 - ndotl), bias * 0.35);
  float cur = proj.z - sb;
  if (pcf == 0) return cur > texture(sm, proj.xy).r ? 0.0 : 1.0;
  vec2 ts = 1.0 / vec2(textureSize(sm, 0));
  float lit = 0.0;
  for (int x = -1; x <= 1; x++) {
    for (int y = -1; y <= 1; y++) {
      lit += cur > texture(sm, proj.xy + vec2(float(x), float(y)) * ts).r ? 0.0 : 1.0;
    }
  }
  return lit / 9.0;
}

void main() {
  vec3 geomN = normalize(v_worldNormal);
  if (!gl_FrontFacing) geomN = -geomN;
  float alphaFloor = specularAlphaFloor(geomN);
  vec4 albedo = u_baseColor;
  if (u_hasBaseColorMap == 1) {
    vec4 t = texture(u_baseColorMap, v_uv);
    albedo.rgb *= srgbToLinear(t.rgb);
    albedo.a *= t.a;
  }
  if (u_alphaCutoff > 0.0 && albedo.a < u_alphaCutoff) discard;
  vec3 N = geomN;
  if (u_hasNormalMap == 1) {
    vec3 mapN = textureGrad(u_normalMap, v_uv, dFdx(v_uv), dFdy(v_uv)).xyz;
    N = perturbNormal(N, v_worldPos, v_uv, mapN, u_normalScale);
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
  if (u_hasOcclusionMap == 1) ao = mix(1.0, texture(u_occlusionMap, v_uv).r, u_occlusionStrength);

  vec3 V = normalize(u_cameraPos - v_worldPos);
  vec3 L = normalize(u_sunDir);
  vec3 F0 = mix(vec3(0.04), albedo.rgb, metallic);
  float geomNdotL = max(dot(geomN, L), 0.0);
  float shadow = u_shadowEnabled == 1 ? sampleShadow(u_shadowMap, v_shadowCoord, u_shadowBias, geomNdotL, u_shadowPcf) : 1.0;
  float NdotL = max(dot(N, L), 0.0);
  vec3 Lo = vec3(0.0);
  if (NdotL > 0.0) {
    float NdotV = max(dot(N, V), 0.001);
    vec3 H = normalize(V + L);
    float NdotH = max(dot(N, H), 0.0);
    float HdotV = max(dot(H, V), 0.0);
    float dr = filterDirectRoughness(roughness, alphaFloor);
    float D = distributionGGX(NdotH, dr);
    float vis = visibilitySmithGGX(NdotV, NdotL, dr);
    vec3 F = fresnelSchlick(HdotV, F0);
    float fDiel = fresnelSchlick(HdotV, vec3(0.04)).r;
    vec3 diffuse = ((1.0 - fDiel) * (1.0 - metallic) * albedo.rgb) / PI;
    Lo = (diffuse + (D * vis) * F) * (u_sunColor * (u_sunIntensity * shadow)) * NdotL;
  }
  float NdotV = max(dot(N, V), 0.001);
  vec3 diffIbl = vec3(0.0);
  vec3 specIbl = vec3(0.0);
  if (u_hasEnvMap == 1) {
    vec3 Nrot = rotateEnvY(N, u_envRotation);
    vec3 Rrot = rotateEnvY(specularDominantDir(N, reflect(-V, N), roughness), u_envRotation);
    vec2 brdf = texture(u_brdfLut, vec2(clamp(NdotV, 0.001, 0.999), clamp(roughness, 0.001, 0.999))).rg;
    vec3 Fss = F0 * brdf.x + brdf.y;
    float Ess = brdf.x + brdf.y;
    float Ems = max(1.0 - Ess, 0.0);
    vec3 Favg = F0 + (vec3(1.0) - F0) / 21.0;
    vec3 Fms = (Fss * Favg) / max(vec3(1.0) - Favg * Ems, vec3(1e-4));
    vec3 FmsEms = u_envMultiScatter == 1 ? (Fms * Ems) : vec3(0.0);
    vec3 prefiltered = textureLod(u_envMap, Rrot, roughness * u_envMaxMip).rgb;
    vec3 envIrr = u_hasIrradianceSh == 1
      ? evalIrradianceSh(Nrot)
      : mix(u_ambientGround, u_ambientSky, N.y * 0.5 + 0.5);
    vec3 multiIrr = u_hasIrradianceSh == 1 ? envIrr : prefiltered;
    specIbl = (prefiltered * Fss + multiIrr * FmsEms) * u_iblIntensity;
    vec3 kS = clamp(Fss + FmsEms, vec3(0.0), vec3(1.0));
    diffIbl = (vec3(1.0) - kS) * (1.0 - metallic) * albedo.rgb * (envIrr * u_ambientIntensity);
  } else {
    vec3 Fa = fresnelSchlickRoughness(NdotV, F0, roughness);
    float fDielA = fresnelSchlickRoughness(NdotV, vec3(0.04), roughness).r;
    vec3 irr = mix(u_ambientGround, u_ambientSky, N.y * 0.5 + 0.5) * u_ambientIntensity;
    diffIbl = (1.0 - fDielA) * (1.0 - metallic) * albedo.rgb * irr;
    if (u_iblIntensity > 0.0001) {
      vec3 R = reflect(-V, N);
      float rh = smoothstep(-0.35 - roughness * 0.45, 0.45 + roughness * 0.45, R.y);
      vec3 hg = mix(u_ambientGround, u_ambientSky, 0.65) * 1.15;
      vec3 er = mix(u_ambientGround * 0.75, u_ambientSky * 1.2, rh);
      float hb = exp(-abs(R.y) * (5.5 - roughness * 3.5));
      er = mix(er, hg, hb * (1.0 - roughness * 0.65) * 0.45);
      float sg = pow(max(dot(R, L), 0.0), mix(96.0, 4.0, roughness * roughness)) * (1.0 - roughness * 0.85) * 0.65;
      er += u_sunColor * sg;
      specIbl = Fa * er * (u_iblIntensity * mix(1.0, 0.32, roughness * roughness));
    }
  }
  vec3 emissive = u_emissive;
  if (u_hasEmissiveMap == 1) emissive *= srgbToLinear(texture(u_emissiveMap, v_uv).rgb);
  vec3 color = Lo + (diffIbl + specIbl) * ao + emissive;
  if (u_applyOutputEncoding == 1) {
    vec3 e = max(color * u_exposure, vec3(0.0));
    vec3 m = u_toneMappingMode == 1 ? toneMapReinhard(e) : (u_toneMappingMode == 2 ? toneMapAces(e) : e);
    color = abs(u_gamma - 2.2) < 0.01 ? linearToSrgb(m) : pow(clamp(m, 0.0, 1.0), vec3(1.0 / max(u_gamma, 0.1)));
  }
  outColor = vec4(color, albedo.a);
}
`;

export const CORE_SHADOW_VERTEX_SHADER = `#version 300 es
precision highp float;
layout(location = 0) in vec3 a_position;
uniform mat4 u_model;
uniform mat4 u_lightViewProj;
void main() {
  gl_Position = u_lightViewProj * u_model * vec4(a_position, 1.0);
}
`;

export const CORE_SHADOW_FRAGMENT_SHADER = `#version 300 es
precision highp float;
void main() {}
`;

export const CORE_POST_VERTEX_SHADER = `#version 300 es
precision highp float;
out vec2 v_uv;
void main() {
  vec2 pos = vec2(float((gl_VertexID & 1) << 2) - 1.0, float((gl_VertexID & 2) << 1) - 1.0);
  v_uv = pos * 0.5 + 0.5;
  gl_Position = vec4(pos, 0.0, 1.0);
}
`;

export const CORE_POST_FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_sceneColor;
uniform int u_toneMappingMode;
uniform float u_exposure;
uniform float u_gamma;
out vec4 outColor;

vec3 linearToSrgb(vec3 c) {
  vec3 x = clamp(c, 0.0, 1.0);
  vec3 lo = x * 12.92;
  vec3 hi = 1.055 * pow(max(x, vec3(0.0031308)), vec3(1.0 / 2.4)) - 0.055;
  return mix(lo, hi, greaterThan(x, vec3(0.0031308)));
}
vec3 toneMapReinhard(vec3 x) { vec3 c = max(x, vec3(0.0)); return c / (c + vec3(1.0)); }
vec3 toneMapAces(vec3 x) {
  vec3 v = min(max(x, vec3(0.0)), vec3(65504.0));
  return clamp((v * (2.51 * v + 0.03)) / (v * (2.43 * v + 0.59) + 0.14), 0.0, 1.0);
}
void main() {
  vec4 src = texture(u_sceneColor, v_uv);
  vec3 e = max(src.rgb * u_exposure, vec3(0.0));
  vec3 m = u_toneMappingMode == 1 ? toneMapReinhard(e) : (u_toneMappingMode == 2 ? toneMapAces(e) : e);
  vec3 outRgb = abs(u_gamma - 2.2) < 0.01 ? linearToSrgb(m) : pow(clamp(m, 0.0, 1.0), vec3(1.0 / max(u_gamma, 0.1)));
  outColor = vec4(outRgb, 1.0);
}
`;
