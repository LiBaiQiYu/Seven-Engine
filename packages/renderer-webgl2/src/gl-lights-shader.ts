/**
 * GLSL ES 3.00 `LightsBlock` UBO declaration and lighting/local-shadow evaluation chunk
 * (ADR-0026, ADR-0123, ADR-0124).
 */
export const LIGHTS_UBO_CHUNK = `
#define MAX_FORWARD_LIGHTS 32
#define MAX_EXTRA_DIRECTIONAL_LIGHTS 3
#define MAX_LOCAL_SHADOW_TILES 8

layout(std140) uniform LightsBlock {
  vec4 u_lightMeta;
  vec4 u_lightPosRange[MAX_FORWARD_LIGHTS];
  vec4 u_lightColorIntensity[MAX_FORWARD_LIGHTS];
  vec4 u_lightSpotDirOuter[MAX_FORWARD_LIGHTS];
  vec4 u_lightSpotInner[MAX_FORWARD_LIGHTS];
  vec4 u_extraDirMeta;
  vec4 u_extraDirDirs[MAX_EXTRA_DIRECTIONAL_LIGHTS];
  vec4 u_extraDirColors[MAX_EXTRA_DIRECTIONAL_LIGHTS];
  vec4 u_localShadowMeta;
  mat4 u_localShadowVP[MAX_LOCAL_SHADOW_TILES];
  vec4 u_voxelBoundsMin;
  vec4 u_voxelInvExtent;
  vec4 u_voxelParams;
};

uniform sampler2D u_localShadowMap;

int selectPointCubeFace(vec3 d) {
  vec3 a = abs(d);
  if (a.x >= a.y && a.x >= a.z) return d.x >= 0.0 ? 0 : 1;
  if (a.y >= a.x && a.y >= a.z) return d.y >= 0.0 ? 2 : 3;
  return d.z >= 0.0 ? 4 : 5;
}

float sampleLocalShadowTile(int tileIdx, vec3 worldPos, float bias, float ndotl) {
  vec4 sc = u_localShadowVP[tileIdx] * vec4(worldPos, 1.0);
  if (sc.w <= 0.0001) return 1.0;
  vec3 proj = (sc.xyz / sc.w) * 0.5 + 0.5;
  if (proj.x <= 0.002 || proj.x >= 0.998 || proj.y <= 0.002 || proj.y >= 0.998 || proj.z <= 0.0 || proj.z >= 1.0) {
    return 1.0;
  }
  vec2 tileOrigin = vec2(float(tileIdx & 3), float((tileIdx >> 2) & 3)) * 0.25;
  float texel = max(u_localShadowMeta.y, 1.0 / 4096.0);
  vec2 tMin = tileOrigin + vec2(texel * 1.5);
  vec2 tMax = tileOrigin + vec2(0.25 - texel * 1.5);
  vec2 uv = clamp(tileOrigin + proj.xy * 0.25, tMin, tMax);
  float curD = proj.z - max(bias * (1.0 - ndotl), bias * 0.35);
  if (u_localShadowMeta.z < 0.5) {
    return curD > texture(u_localShadowMap, uv).r ? 0.0 : 1.0;
  }
  float lit = 0.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 suv = clamp(uv + vec2(float(x), float(y)) * texel, tMin, tMax);
      lit += curD > texture(u_localShadowMap, suv).r ? 0.0 : 1.0;
    }
  }
  return lit / 9.0;
}

float sampleLocalShadow(vec4 slotInfo, vec3 worldPos, vec3 lightPos, vec3 N, vec3 L) {
  int baseSlot = int(slotInfo.y + 0.5);
  if (baseSlot < 0 || u_localShadowMeta.x < 0.5) return 1.0;
  int tileIdx = slotInfo.w > 0.5 ? baseSlot + selectPointCubeFace(worldPos - lightPos) : baseSlot;
  if (tileIdx < 0 || tileIdx >= MAX_LOCAL_SHADOW_TILES) return 1.0;
  return sampleLocalShadowTile(tileIdx, worldPos, slotInfo.z, max(dot(N, L), 0.0));
}

vec3 evaluateDynamicLights(
  vec3 worldPos,
  vec3 N,
  vec3 V,
  vec3 albedo,
  float metallic,
  float roughness,
  vec3 F0,
  bool evalSss
) {
  int lightCount = int(u_lightMeta.x + 0.5);
  vec3 acc = vec3(0.0);
  for (int i = 0; i < MAX_FORWARD_LIGHTS; i++) {
    if (i >= lightCount) break;
    vec4 pr = u_lightPosRange[i];
    vec3 toLight = pr.xyz - worldPos;
    float distSq = dot(toLight, toLight);
    float range = max(pr.w, 0.001);
    if (distSq >= range * range) continue;
    float dist = sqrt(max(distSq, 0.0001));
    vec3 L = toLight / dist;

    vec4 slotInfo = u_lightSpotInner[i];
    float spotAtten = 1.0;
    vec4 spotDirOuter = u_lightSpotDirOuter[i];
    if (spotDirOuter.w > -1.5) {
      float cosTheta = dot(-L, spotDirOuter.xyz);
      float outerCos = spotDirOuter.w;
      float innerCos = max(slotInfo.x, outerCos + 0.002);
      spotAtten = smoothstep(outerCos, innerCos, cosTheta);
      if (spotAtten <= 0.001) continue;
    }

    float ratio = dist / range;
    float r2 = ratio * ratio;
    float window = clamp(1.0 - r2 * r2, 0.0, 1.0);
    float atten = ((window * window) / (distSq + 1.0)) * spotAtten;
    if (slotInfo.y >= -0.5) {
      atten *= sampleLocalShadow(slotInfo, worldPos, pr.xyz, N, L);
      if (atten <= 0.0001) continue;
    }
    vec4 ci = u_lightColorIntensity[i];
    vec3 radiance = ci.rgb * (ci.a * atten);
    acc += evaluateDirectPbr(N, V, L, radiance, albedo, metallic, roughness, F0);
    if (evalSss) {
      acc += evaluateSubsurfaceBounce(N, V, L, radiance, albedo);
    }
  }
  int dirCount = int(u_extraDirMeta.x + 0.5);
  for (int i = 0; i < MAX_EXTRA_DIRECTIONAL_LIGHTS; i++) {
    if (i >= dirCount) break;
    vec3 L = u_extraDirDirs[i].xyz;
    vec4 ci = u_extraDirColors[i];
    vec3 radiance = ci.rgb * ci.a;
    acc += evaluateDirectPbr(N, V, L, radiance, albedo, metallic, roughness, F0);
    if (evalSss) {
      acc += evaluateSubsurfaceBounce(N, V, L, radiance, albedo);
    }
  }
  return acc;
}
`;
