/**
 * GLSL ES 3.00 `LightsBlock` UBO declaration and dynamic point/spot water lighting chunk (ADR-0134).
 * Matches `gl-lights-shader.ts` `std140` layout byte-for-byte.
 */
export const WATER_LIGHTING_CHUNK = `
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

vec3 evaluateWaterDynamicLights(
  vec3 worldPos,
  vec3 N,
  vec3 V,
  float specRough,
  vec3 shallowRgb,
  float fresnel,
  float time,
  float scatterScale
) {
  int lightCount = int(u_lightMeta.x + 0.5);
  vec3 acc = vec3(0.0);
  for (int i = 0; i < MAX_FORWARD_LIGHTS; i++) {
    if (i >= lightCount) break;
    vec4 pr = u_lightPosRange[i];
    vec3 delta = pr.xyz - worldPos;
    float d2 = dot(delta, delta);
    float range = max(pr.w, 0.001);
    if (d2 >= range * range) continue;
    float dist = sqrt(max(d2, 0.0001));
    vec3 L = delta / dist;
    vec4 spotDirOuter = u_lightSpotDirOuter[i];
    float cone = 1.0;
    if (spotDirOuter.w > -1.5) {
      cone = smoothstep(spotDirOuter.w, max(u_lightSpotInner[i].x, spotDirOuter.w + 0.002), dot(-L, spotDirOuter.xyz));
      if (cone <= 0.001) continue;
    }
    float ratio = dist / range;
    float fade = clamp(1.0 - ratio * ratio * ratio * ratio, 0.0, 1.0);
    float atten = fade * fade * cone / (1.0 + d2);
    vec4 ci = u_lightColorIntensity[i];
    vec3 rad = ci.rgb * (ci.a * atten);
    float glint = evaluateWaterSpecularGGX(N, V, L, clamp(specRough * 1.6, 0.05, 0.22));
    float broad = evaluateWaterSpecularGGX(N, V, L, clamp(specRough * 3.8, 0.14, 0.42)) * 0.28;
    float nearWater = exp(-max(abs(pr.y - worldPos.y) - 0.45, 0.0) * 1.05);
    float shimmer = 0.72 + 0.56 * sin(worldPos.x * 2.4 + time * 2.8 + cos(worldPos.z * 2.3 - time * 2.2) * 1.4) * 0.5 + 0.28;
    vec3 tintMix = mix(vec3(1.0), shallowRgb * 2.6 + vec3(0.32), 0.32);
    vec3 volHalo = tintMix * (0.58 * nearWater * shimmer * scatterScale * (1.0 - fresnel * 0.65));
    vec3 surfScatter = shallowRgb * (0.32 * (1.0 - fresnel) * max(L.y, 0.12));
    acc += rad * ((glint + broad) * (0.38 + 0.62 * fresnel) + surfScatter + volHalo);
  }
  return acc;
}
`;
