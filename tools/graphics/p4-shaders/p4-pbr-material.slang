// P4 Workload B: Real-world Textured + UBO PBR Material (Vertex + Fragment) in canonical Slang.

static const float PI = 3.14159265359;

struct MaterialUniforms {
  float4x4 mvp;
  float4x4 model;
  float3x3 normalMat;
  float4 cameraPos;
  float4 lightDir;
  float4 lightColor;
  float4 material; // x=metallic, y=roughness, z=exposure, w=ambient
};

[[vk::binding(0, 0)]]
ConstantBuffer<MaterialUniforms> u;

[[vk::binding(1, 0)]]
Texture2D<float4> baseTex;

[[vk::binding(2, 0)]]
SamplerState baseSampler;

struct VsIn {
  [[vk::location(0)]] float3 position : POSITION;
  [[vk::location(1)]] float3 normal : NORMAL;
  [[vk::location(2)]] float2 uv : TEXCOORD0;
};

struct VsOut {
  float4 clipPos : SV_Position;
  [[vk::location(0)]] float3 worldPos : TEXCOORD0;
  [[vk::location(1)]] float3 worldNormal : TEXCOORD1;
  [[vk::location(2)]] float2 uv : TEXCOORD2;
};

[shader("vertex")]
VsOut vs_main(VsIn inp) {
  VsOut o;
  float4 wp = mul(u.model, float4(inp.position, 1.0));
  o.clipPos = mul(u.mvp, float4(inp.position, 1.0));
  o.worldPos = wp.xyz;
  o.worldNormal = normalize(mul(u.normalMat, inp.normal));
  o.uv = inp.uv;
  return o;
}

float specularAlphaFloor(float3 normal) {
  float3 dx = ddx(normal);
  float3 dy = ddy(normal);
  return sqrt(min((dot(dx, dx) + dot(dy, dy)) / 6.0, 0.01));
}

float filterDirectRoughness(float r, float alphaFloor) {
  float a = r * r;
  float delta = max(2.0 * alphaFloor - a, 0.0);
  return sqrt(a + delta * delta / max(4.0 * alphaFloor, a));
}

float distributionGGX(float NdotH, float roughness) {
  float a = roughness * roughness;
  float a2 = a * a;
  float x = clamp(NdotH, 0.0, 1.0);
  float denom = (1.0 - x) * (1.0 + x) + a2 * x * x;
  return a2 / (PI * denom * denom);
}

float visibilitySmithGGX(float NdotV, float NdotL, float roughness) {
  float a = roughness * roughness;
  float a2 = a * a;
  float ggxV = NdotL * sqrt(NdotV * NdotV + a2 * (1.0 - NdotV) * (1.0 + NdotV));
  float ggxL = NdotV * sqrt(NdotL * NdotL + a2 * (1.0 - NdotL) * (1.0 + NdotL));
  return 0.5 / max(ggxV + ggxL, 1e-7);
}

float3 fresnelSchlick(float cosTheta, float3 f0) {
  float t = clamp(1.0 - cosTheta, 0.0, 1.0);
  float t2 = t * t;
  return f0 + (float3(1.0, 1.0, 1.0) - f0) * (t2 * t2 * t);
}

float3 toneMapAces(float3 x) {
  float3 c = min(max(x, float3(0.0, 0.0, 0.0)), float3(65504.0, 65504.0, 65504.0));
  return clamp((c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14), float3(0.0, 0.0, 0.0), float3(1.0, 1.0, 1.0));
}

float3 linearToSrgb(float3 x) {
  float3 c = clamp(x, float3(0.0, 0.0, 0.0), float3(1.0, 1.0, 1.0));
  float3 lo = c * 12.92;
  float3 hi = 1.055 * pow(c, float3(1.0 / 2.4, 1.0 / 2.4, 1.0 / 2.4)) - 0.055;
  return select(c > float3(0.0031308, 0.0031308, 0.0031308), hi, lo);
}

[shader("fragment")]
float4 fs_main(VsOut inp) : SV_Target0 {
  float3 N = normalize(inp.worldNormal);
  float3 V = normalize(u.cameraPos.xyz - inp.worldPos);
  float3 L = normalize(u.lightDir.xyz);
  float3 albedo = baseTex.Sample(baseSampler, inp.uv).rgb;
  float metallic = u.material.x;
  float alphaFloor = specularAlphaFloor(N);
  float roughness = filterDirectRoughness(max(u.material.y, 0.04), alphaFloor);
  float NdotV = max(dot(N, V), 0.001);
  float NdotL = max(dot(N, L), 0.0);
  float3 color = albedo * u.material.w * (1.0 - metallic);
  if (NdotL > 0.0) {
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
    color = color + (diffuse + spec) * u.lightColor.rgb * u.lightColor.w * NdotL;
  }
  float3 srgb = linearToSrgb(toneMapAces(color * u.material.z));
  return float4(srgb, 1.0);
}
