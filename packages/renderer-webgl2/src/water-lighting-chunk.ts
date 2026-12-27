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
  float f0,
  vec3 shallowRgb,
  float fresnel,
  float time,
  float scatterScale,
  out vec3 outSpecular
) {
  int lightCount = int(u_lightMeta.x + 0.5);
  vec3 acc = vec3(0.0);
  vec3 specAcc = vec3(0.0);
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
    // Physical dielectric specular: GGX weighted by Schlick Fresnel F(V·H), no ad-hoc reflectance lift.
    // Raise the minimum lobe roughness so lamp reflections stay broad & liquid instead of foil-fine.
    float glint = evaluateWaterSpecularFresnelGGX(N, V, L, clamp(specRough * 1.8, 0.16, 0.28), f0) * 0.85;
    float broad = evaluateWaterSpecularFresnelGGX(N, V, L, clamp(specRough * 3.8, 0.16, 0.42), f0) * 0.24;
    vec3 spec = rad * (glint + broad);
    specAcc += spec;
    // Underwater scatter / halo: weight by horizontal footprint and soft vertical falloff so
    // near-water lights (e.g. runes) scatter strongly while elevated torches stay crisp & clear.
    float horizDist = length(pr.xz - worldPos.xz);
    float nearWater = exp(-max(horizDist - 0.6, 0.0) * 0.16);
    float vertFalloff = exp(-max(abs(pr.y - worldPos.y) - 0.85, 0.0) * 0.45);
    float shimmer = 1.0 + 0.22 * sin(worldPos.x * 2.1 + time * 2.4 + cos(worldPos.z * 2.0 - time * 2.0) * 1.2);
    vec3 tintMix = mix(vec3(1.0), shallowRgb * 2.2 + vec3(0.12), 0.52);
    vec3 volHalo = rad * tintMix * (0.28 * nearWater * vertFalloff * shimmer * scatterScale * (1.0 - fresnel * 0.8));
    vec3 surfScatter = rad * mix(shallowRgb, vec3(1.0), 0.18) * (0.065 * vertFalloff * (1.0 - fresnel) * max(L.y, 0.12));
    acc += spec + volHalo + surfScatter;
  }
  outSpecular = specAcc;
  return acc;
}
`;
