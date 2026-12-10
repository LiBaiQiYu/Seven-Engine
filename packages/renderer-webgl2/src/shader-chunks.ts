/**
 * Modular GLSL ES 3.00 shader chunks for M2 PBR, Normal Mapping, Directional Shadow PCF,
 * and Filmic Output Encoding (URE-TD-001 §9.5–§9.8, ADR-0006).
 */

export const NORMAL_PERTURB_CHUNK = `
vec3 perturbNormal(vec3 N, vec3 worldPos, vec2 uv, vec3 mapN, float scale) {
  vec3 dp1 = dFdx(worldPos);
  vec3 dp2 = dFdy(worldPos);
  vec2 duv1 = dFdx(uv);
  vec2 duv2 = dFdy(uv);
  vec3 dp2perp = cross(dp2, N);
  vec3 dp1perp = cross(N, dp1);
  vec3 T = dp2perp * duv1.x + dp1perp * duv2.x;
  vec3 B = dp2perp * duv1.y + dp1perp * duv2.y;
  float maxLen = max(dot(T, T), dot(B, B));
  if (maxLen < 1e-10) return N;
  float invmax = inversesqrt(maxLen);
  mat3 TBN = mat3(T * invmax, B * invmax, N);
  vec3 n = mapN * 2.0 - 1.0;
  n.xy *= scale;
  return normalize(TBN * n);
}
`;

export const SHADOW_SAMPLING_CHUNK = `
float sampleDirectionalShadow(
  sampler2D shadowMap,
  vec4 shadowCoord,
  float bias,
  float ndotl,
  int pcfEnabled
) {
  vec3 proj = shadowCoord.xyz / max(shadowCoord.w, 0.0001);
  proj = proj * 0.5 + 0.5;
  if (
    proj.x <= 0.001 || proj.x >= 0.999 ||
    proj.y <= 0.001 || proj.y >= 0.999 ||
    proj.z <= 0.0 || proj.z >= 1.0
  ) {
    return 1.0;
  }

  float slopeBias = max(bias * (1.0 - ndotl), bias * 0.35);
  float currentDepth = proj.z - slopeBias;

  if (pcfEnabled == 0) {
    float closest = texture(shadowMap, proj.xy).r;
    return currentDepth > closest ? 0.0 : 1.0;
  }

  vec2 texelSize = 1.0 / vec2(textureSize(shadowMap, 0));
  float lit = 0.0;
  for (int x = -1; x <= 1; x++) {
    for (int y = -1; y <= 1; y++) {
      float pcfDepth = texture(shadowMap, proj.xy + vec2(float(x), float(y)) * texelSize).r;
      lit += currentDepth > pcfDepth ? 0.0 : 1.0;
    }
  }
  return lit / 9.0;
}

float sampleCsmAtlasCascade(
  sampler2D shadowMap,
  mat4 lightVP,
  vec3 worldPos,
  int cascadeIndex,
  float bias,
  float ndotl,
  int pcfEnabled
) {
  vec4 sc = lightVP * vec4(worldPos, 1.0);
  vec3 proj = sc.xyz / max(sc.w, 0.0001);
  proj = proj * 0.5 + 0.5;
  if (proj.x <= 0.004 || proj.x >= 0.996 || proj.y <= 0.004 || proj.y >= 0.996 || proj.z <= 0.0 || proj.z >= 1.0) {
    return 1.0;
  }
  vec2 texelSize = 1.0 / vec2(textureSize(shadowMap, 0));
  vec2 tileOrigin = vec2(float(cascadeIndex & 1), float((cascadeIndex >> 1) & 1)) * 0.5;
  vec2 tileMin = tileOrigin + texelSize * 1.5;
  vec2 tileMax = tileOrigin + vec2(0.5) - texelSize * 1.5;
  vec2 atlasUv = clamp(tileOrigin + proj.xy * 0.5, tileMin, tileMax);
  float cascadeScale = 1.0 + float(cascadeIndex) * 0.45;
  float slopeBias = max(bias * cascadeScale * (1.0 - ndotl), bias * cascadeScale * 0.38);
  float curD = proj.z - slopeBias;
  if (pcfEnabled == 0) {
    return curD > texture(shadowMap, atlasUv).r ? 0.0 : 1.0;
  }
  float lit = 0.0;
  for (int x = -1; x <= 1; x++) {
    for (int y = -1; y <= 1; y++) {
      vec2 uv = clamp(atlasUv + vec2(float(x), float(y)) * texelSize, tileMin, tileMax);
      lit += curD > texture(shadowMap, uv).r ? 0.0 : 1.0;
    }
  }
  return lit / 9.0;
}

float sampleCsmShadow(
  sampler2D shadowMap,
  vec3 worldPos,
  float viewZ,
  mat4 csmMatrices[4],
  vec4 csmSplits,
  int cascadeCount,
  float blendFrac,
  float bias,
  float ndotl,
  int pcfEnabled
) {
  int c = cascadeCount - 1;
  if (viewZ <= csmSplits.x) c = 0;
  else if (cascadeCount > 1 && viewZ <= csmSplits.y) c = 1;
  else if (cascadeCount > 2 && viewZ <= csmSplits.z) c = 2;
  float s0 = sampleCsmAtlasCascade(shadowMap, csmMatrices[c], worldPos, c, bias, ndotl, pcfEnabled);
  if (c + 1 < cascadeCount && blendFrac > 0.001) {
    float splitEnd = c == 0 ? csmSplits.x : (c == 1 ? csmSplits.y : csmSplits.z);
    float prevEnd = c == 0 ? 0.0 : (c == 1 ? csmSplits.x : csmSplits.y);
    float band = max((splitEnd - prevEnd) * blendFrac, 0.25);
    float t = clamp((viewZ - (splitEnd - band)) / band, 0.0, 1.0);
    if (t > 0.001) {
      float s1 = sampleCsmAtlasCascade(shadowMap, csmMatrices[c + 1], worldPos, c + 1, bias, ndotl, pcfEnabled);
      return mix(s0, s1, t);
    }
  }
  return s0;
}
`;

export const OUTPUT_ENCODING_CHUNK = `
vec3 toneMapAces(vec3 x) {
  const float a = 2.51;
  const float b = 0.03;
  const float c = 2.43;
  const float d = 0.59;
  const float e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

vec3 applyToneMappingAndGamma(vec3 linearColor, int mode, float exposure, float gamma) {
  vec3 exposed = max(linearColor * exposure, vec3(0.0));
  vec3 mapped = exposed;
  if (mode == 1) {
    mapped = exposed / (exposed + vec3(1.0));
  } else if (mode == 2) {
    mapped = toneMapAces(exposed);
  }
  return pow(clamp(mapped, 0.0, 1.0), vec3(1.0 / max(gamma, 0.1)));
}
`;

export const PBR_BRDF_CHUNK = `
const float PI = 3.14159265359;

float distributionGGX(float NdotH, float roughness) {
  float a = roughness * roughness;
  float a2 = max(a * a, 0.0001);
  float denom = NdotH * NdotH * (a2 - 1.0) + 1.0;
  return a2 / max(PI * denom * denom, 0.0001);
}

float geometrySchlickGGX(float NdotX, float roughness) {
  float r = roughness + 1.0;
  float k = (r * r) / 8.0;
  return NdotX / max(NdotX * (1.0 - k) + k, 0.0001);
}

float geometrySmith(float NdotV, float NdotL, float roughness) {
  return geometrySchlickGGX(NdotV, roughness) * geometrySchlickGGX(NdotL, roughness);
}

vec3 fresnelSchlick(float cosTheta, vec3 F0) {
  float t = clamp(1.0 - cosTheta, 0.0, 1.0);
  float t2 = t * t;
  return F0 + (1.0 - F0) * (t2 * t2 * t);
}

vec3 fresnelSchlickRoughness(float cosTheta, vec3 F0, float roughness) {
  float t = clamp(1.0 - cosTheta, 0.0, 1.0);
  float t2 = t * t;
  return F0 + (max(vec3(1.0 - roughness), F0) - F0) * (t2 * t2 * t);
}

vec3 evaluateDirectPbr(
  vec3 N,
  vec3 V,
  vec3 L,
  vec3 radiance,
  vec3 albedo,
  float metallic,
  float roughness,
  vec3 F0
) {
  float NdotL = max(dot(N, L), 0.0);
  if (NdotL <= 0.0) {
    return vec3(0.0);
  }
  float NdotV = max(dot(N, V), 0.001);
  vec3 H = normalize(V + L);
  float NdotH = max(dot(N, H), 0.0);
  float HdotV = max(dot(H, V), 0.0);

  float D = distributionGGX(NdotH, roughness);
  float G = geometrySmith(NdotV, NdotL, roughness);
  vec3 F = fresnelSchlick(HdotV, F0);

  vec3 specular = (D * G * F) / max(4.0 * NdotV * NdotL, 0.001);
  vec3 kD = (vec3(1.0) - F) * (1.0 - metallic);
  vec3 diffuse = (kD * albedo) / PI;
  return (diffuse + specular) * radiance * NdotL;
}

vec3 evaluateAnalyticIbl(
  vec3 N,
  vec3 V,
  vec3 sunDir,
  vec3 sunColor,
  vec3 skyColor,
  vec3 groundColor,
  float ambientIntensity,
  float iblIntensity,
  vec3 albedo,
  float metallic,
  float roughness,
  vec3 F0,
  float ao
) {
  float NdotV = max(dot(N, V), 0.001);
  vec3 F = fresnelSchlickRoughness(NdotV, F0, roughness);
  vec3 kD = (vec3(1.0) - F) * (1.0 - metallic);

  float hemi = N.y * 0.5 + 0.5;
  vec3 irradiance = mix(groundColor, skyColor, hemi) * ambientIntensity;
  vec3 diffuseIbl = kD * albedo * irradiance;

  vec3 R = reflect(-V, N);
  float reflHemi = smoothstep(-0.35 - roughness * 0.45, 0.45 + roughness * 0.45, R.y);
  vec3 horizonGlow = mix(groundColor, skyColor, 0.65) * 1.15;
  vec3 envRefl = mix(groundColor * 0.75, skyColor * 1.2, reflHemi);
  float horizonBand = exp(-abs(R.y) * (5.5 - roughness * 3.5));
  envRefl = mix(envRefl, horizonGlow, horizonBand * (1.0 - roughness * 0.65) * 0.45);

  float sunSpecExp = mix(96.0, 4.0, roughness * roughness);
  float sunGlint = pow(max(dot(R, sunDir), 0.0), sunSpecExp) * (1.0 - roughness * 0.85) * 0.65;
  envRefl += sunColor * sunGlint;

  float envAtten = mix(1.0, 0.32, roughness * roughness);
  vec3 specularIbl = F * envRefl * (iblIntensity * envAtten);

  return (diffuseIbl + specularIbl) * ao;
}
`;

export const OCT_NORMAL_CHUNK = `
vec2 octSignNotZero(vec2 v) {
  return vec2(v.x >= 0.0 ? 1.0 : -1.0, v.y >= 0.0 ? 1.0 : -1.0);
}

vec2 encodeOctNormal(vec3 n) {
  vec3 nn = normalize(n);
  float l1 = abs(nn.x) + abs(nn.y) + abs(nn.z);
  vec2 p = nn.xy / max(l1, 1e-5);
  if (nn.z < 0.0) {
    p = (1.0 - abs(p.yx)) * octSignNotZero(p);
  }
  return p * 0.5 + 0.5;
}

vec3 decodeOctNormal(vec2 e) {
  vec2 f = e * 2.0 - 1.0;
  vec3 n = vec3(f.x, f.y, 1.0 - abs(f.x) - abs(f.y));
  float t = clamp(-n.z, 0.0, 1.0);
  n.x += n.x >= 0.0 ? -t : t;
  n.y += n.y >= 0.0 ? -t : t;
  return normalize(n);
}
`;

export const WET_PUDDLE_CHUNK = `
float wetHash21(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

float wetNoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(wetHash21(i), wetHash21(i + vec2(1.0, 0.0)), u.x),
    mix(wetHash21(i + vec2(0.0, 1.0)), wetHash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float evaluateWetPuddleMask(vec3 worldPos, vec3 N, float wetness, float puddleScale) {
  if (wetness <= 0.001) return 0.0;
  if (puddleScale <= 0.001) return wetness;
  vec2 p = worldPos.xz * puddleScale;
  float n = wetNoise2(p) * 0.62 + wetNoise2(p * 2.35 + vec2(4.1, -2.7)) * 0.28 + wetNoise2(p * 5.2) * 0.1;
  float upMask = smoothstep(0.55, 0.92, N.y);
  float threshold = mix(0.86, 0.34, wetness);
  float puddle = smoothstep(threshold - 0.09, threshold + 0.09, n) * upMask;
  return clamp(max(wetness * 0.28, puddle * wetness), 0.0, 1.0);
}
`;

export const LINEAR_DEPTH_CHUNK = `
float linearizeSceneDepth(float depthBuf, vec2 nearFar, int isOrtho) {
  float near = max(nearFar.x, 0.001);
  float far = max(nearFar.y, near + 0.01);
  if (isOrtho == 1) {
    return mix(near, far, depthBuf);
  }
  float ndc = depthBuf * 2.0 - 1.0;
  return (2.0 * near * far) / max(far + near - ndc * (far - near), 0.0001);
}
`;

export const WORLD_OVERLAY_CHUNK = `
uniform int u_worldOverlayEnabled;
uniform sampler2D u_worldOverlayMap;
uniform vec4 u_worldOverlayBounds;
uniform float u_worldOverlayMinBrightness;
uniform float u_worldOverlayDesaturation;
uniform vec3 u_worldOverlayUnseenTint;
uniform vec3 u_worldOverlayHighlightColor;
uniform vec3 u_worldOverlayAccentColor;

vec3 applyWorldOverlay(vec3 linearColor, vec3 worldPos) {
  if (u_worldOverlayEnabled == 0) {
    return linearColor;
  }
  vec2 uv = clamp(
    (worldPos.xz - u_worldOverlayBounds.xy) * u_worldOverlayBounds.zw,
    vec2(0.0),
    vec2(1.0)
  );
  vec4 mask = texture(u_worldOverlayMap, uv);
  float vis = mask.r;
  float shadeT = 1.0 - vis;
  float luma = dot(linearColor, vec3(0.2126, 0.7152, 0.0722));
  vec3 desat = mix(linearColor, vec3(luma), u_worldOverlayDesaturation * shadeT);
  float brightness = mix(u_worldOverlayMinBrightness, 1.0, vis);
  vec3 shaded = desat * brightness + u_worldOverlayUnseenTint * (shadeT * 0.24);
  shaded += u_worldOverlayHighlightColor * (mask.g * 0.9);
  shaded += u_worldOverlayAccentColor * (mask.b * 0.7);
  return shaded;
}
`;
