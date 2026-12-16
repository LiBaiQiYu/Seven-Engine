// P4 Workload A: Unified G001-G009 PBR & color math core in canonical Slang.
// Compiled to WGSL and GLSL ES 3.00 via slangc.

static const float PI = 3.14159265359;

[[vk::binding(0, 0)]]
Texture2D<float4> samples;

float distributionGGX(float NdotH, float roughness) {
  float a = roughness * roughness;
  float a2 = a * a;
  float x = clamp(NdotH, 0.0, 1.0);
  float denom = (1.0 - x) * (1.0 + x) + a2 * x * x;
  return a2 / (PI * denom * denom);
}

float3 fresnelSchlick(float cosTheta, float3 f0) {
  float t = clamp(1.0 - cosTheta, 0.0, 1.0);
  float t2 = t * t;
  return f0 + (float3(1.0, 1.0, 1.0) - f0) * (t2 * t2 * t);
}

float visibilitySmithGGX(float NdotV, float NdotL, float roughness) {
  float a = roughness * roughness;
  float a2 = a * a;
  float ggxV = NdotL * sqrt(NdotV * NdotV + a2 * (1.0 - NdotV) * (1.0 + NdotV));
  float ggxL = NdotV * sqrt(NdotL * NdotL + a2 * (1.0 - NdotL) * (1.0 + NdotL));
  return 0.5 / max(ggxV + ggxL, 1e-7);
}

float3 evaluateDirectPbr(
  float3 N,
  float3 V,
  float3 L,
  float3 albedo,
  float metallic,
  float roughness,
  float3 radiance
) {
  float NdotV = max(dot(N, V), 0.001);
  float NdotL = max(dot(N, L), 0.0);
  if (NdotL <= 0.0) {
    return float3(0.0, 0.0, 0.0);
  }
  float3 H = normalize(V + L);
  float NdotH = max(dot(N, H), 0.0);
  float HdotV = max(dot(H, V), 0.0);
  float3 F0 = lerp(float3(0.04, 0.04, 0.04), albedo, metallic);
  float D = distributionGGX(NdotH, roughness);
  float Vis = visibilitySmithGGX(NdotV, NdotL, roughness);
  float3 F = fresnelSchlick(HdotV, F0);
  float fDiel = fresnelSchlick(HdotV, float3(0.04, 0.04, 0.04)).x;
  float3 spec = (D * Vis) * F;
  float3 diffuse = (1.0 - fDiel) * (1.0 - metallic) * albedo / PI;
  return (diffuse + spec) * radiance * NdotL;
}

float linearToSrgb1(float x) {
  float c = clamp(x, 0.0, 1.0);
  if (c <= 0.0031308) {
    return c * 12.92;
  }
  return 1.055 * pow(c, 1.0 / 2.4) - 0.055;
}

float srgbToLinear1(float x) {
  float c = clamp(x, 0.0, 1.0);
  if (c <= 0.04045) {
    return c / 12.92;
  }
  return pow((c + 0.055) / 1.055, 2.4);
}

float3 transformNormalShear(float shear, float3 n) {
  // Columns of M = [[2, shear, 0], [0, 0.5, 0], [0, 0, 1]]
  float3 c0 = float3(2.0, 0.0, 0.0);
  float3 c1 = float3(shear, 0.5, 0.0);
  float3 c2 = float3(0.0, 0.0, 1.0);
  float3 r0 = cross(c1, c2);
  float3 r1 = cross(c2, c0);
  float3 r2 = cross(c0, c1);
  float det = dot(c0, r0);
  if (abs(det) < 1e-12) {
    return n;
  }
  float invDet = 1.0 / det;
  float3 nc0 = r0 * invDet;
  float3 nc1 = r1 * invDet;
  float3 nc2 = r2 * invDet;
  return normalize(nc0 * n.x + nc1 * n.y + nc2 * n.z);
}

float linearizeDepth(float depth, float nearP, float farP) {
  return (nearP * farP) / max(farP * (1.0 - depth) + nearP * depth, 1e-6);
}

float toneMapReinhard1(float x) {
  float c = min(max(x, 0.0), 65504.0);
  return c / (c + 1.0);
}

float toneMapAces1(float x) {
  float c = min(max(x, 0.0), 65504.0);
  return clamp((c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14), 0.0, 1.0);
}

[shader("vertex")]
float4 vs_main(uint vid : SV_VertexID) : SV_Position {
  float x = (vid == 1u) ? 3.0 : -1.0;
  float y = (vid == 2u) ? 3.0 : -1.0;
  return float4(x, y, 0.0, 1.0);
}

[shader("fragment")]
float4 fs_main(float4 pos : SV_Position) : SV_Target0 {
  int2 coord = int2(int(pos.x), int(pos.y));
  float4 p = samples.Load(int3(coord, 0));
  int mode = coord.y;
  float outVal = 0.0;
  if (mode == 0) {
    outVal = distributionGGX(p.x, p.y);
  } else if (mode == 1) {
    outVal = fresnelSchlick(p.x, float3(p.y, p.y, p.y)).x;
  } else if (mode == 2) {
    outVal = visibilitySmithGGX(p.x, p.y, p.z);
  } else if (mode == 3) {
    float cv = clamp(p.x, 0.05, 0.999);
    float cl = clamp(p.y, 0.05, 0.999);
    float3 N = float3(0.0, 0.0, 1.0);
    float3 V = float3(sqrt(max(1.0 - cv * cv, 0.0)), 0.0, cv);
    float3 L = float3(-sqrt(max(1.0 - cl * cl, 0.0)), 0.0, cl);
    float3 c = evaluateDirectPbr(N, V, L, float3(0.85, 0.62, 0.25), 0.5, p.z, float3(1.0, 1.0, 1.0));
    outVal = c.x;
  } else if (mode == 4) {
    if (p.y < 0.5) {
      outVal = linearToSrgb1(p.x);
    } else {
      outVal = srgbToLinear1(p.x);
    }
  } else if (mode == 5) {
    float3 t = transformNormalShear(p.x, normalize(float3(0.5, 0.7, 0.5)));
    outVal = t.x;
  } else if (mode == 6) {
    outVal = linearizeDepth(p.x, p.y, p.z);
  } else {
    if (p.y < 0.5) {
      outVal = toneMapReinhard1(p.x);
    } else {
      outVal = toneMapAces1(p.x);
    }
  }
  return float4(outVal, 0.0, 0.0, 1.0);
}
