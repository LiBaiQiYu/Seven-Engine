import { GLSL_LATTICE_NOISE } from './glsl-lattice-noise';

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
  float scaleP = max(
    max(abs(dp1.x), max(abs(dp1.y), abs(dp1.z))),
    max(abs(dp2.x), max(abs(dp2.y), abs(dp2.z)))
  );
  float scaleUv = max(max(abs(duv1.x), abs(duv1.y)), max(abs(duv2.x), abs(duv2.y)));
  if (scaleP <= 1e-18 || scaleUv <= 1e-18) return N;
  vec3 ndp1 = dp1 / scaleP;
  vec3 ndp2 = dp2 / scaleP;
  vec2 nduv1 = duv1 / scaleUv;
  vec2 nduv2 = duv2 / scaleUv;
  vec3 dp2perp = cross(ndp2, N);
  vec3 dp1perp = cross(N, ndp1);
  vec3 T = dp2perp * nduv1.x + dp1perp * nduv2.x;
  vec3 B = dp2perp * nduv1.y + dp1perp * nduv2.y;
  float maxLen = max(dot(T, T), dot(B, B));
  if (maxLen < 1e-6) return N;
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
  vec3 geomN,
  float normalBias,
  int cascadeIndex,
  float bias,
  float ndotl,
  int pcfEnabled
) {
  // Scale world-space normal bias proportionally with cascade texel footprint along geometric normal
  float nBias = normalBias * (1.0 + float(cascadeIndex) * 1.35);
  vec4 sc = lightVP * vec4(worldPos + geomN * nBias, 1.0);
  vec3 proj = sc.xyz / max(sc.w, 0.0001);
  proj = proj * 0.5 + 0.5;
  if (proj.x <= 0.004 || proj.x >= 0.996 || proj.y <= 0.004 || proj.y >= 0.996 || proj.z <= 0.0 || proj.z >= 1.0) {
    return 1.0;
  }
  vec2 mapSize = vec2(textureSize(shadowMap, 0));
  vec2 texelSize = 1.0 / mapSize;
  vec2 tileOrigin = vec2(float(cascadeIndex & 1), float((cascadeIndex >> 1) & 1)) * 0.5;
  vec2 tileMin = tileOrigin + texelSize * 1.5;
  vec2 tileMax = tileOrigin + vec2(0.5) - texelSize * 1.5;
  vec2 atlasUv = clamp(tileOrigin + proj.xy * 0.5, tileMin, tileMax);
  float cascadeScale = 1.0 + float(cascadeIndex) * 0.65;
  float slopeBias = max(bias * cascadeScale * (1.0 - ndotl), bias * cascadeScale * 0.45);
  float curD = proj.z - slopeBias;
  if (pcfEnabled == 0) {
    return curD > texture(shadowMap, atlasUv).r ? 0.0 : 1.0;
  }

  // Continuous bilinear-weighted 3x3 tent PCF (9 taps, eliminates blocky shadow staircase texels)
  vec2 texPos = atlasUv * mapSize - 0.5;
  vec2 frac = fract(texPos);
  vec2 baseUv = (floor(texPos) + 0.5) * texelSize;
  float wx[3] = float[3](1.0 - frac.x, 1.0, frac.x);
  float wy[3] = float[3](1.0 - frac.y, 1.0, frac.y);
  float lit = 0.0;
  for (int y = -1; y <= 1; y++) {
    float rowW = wy[y + 1];
    for (int x = -1; x <= 1; x++) {
      vec2 uv = clamp(baseUv + vec2(float(x), float(y)) * texelSize, tileMin, tileMax);
      float vis = curD > texture(shadowMap, uv).r ? 0.0 : 1.0;
      lit += vis * (wx[x + 1] * rowW);
    }
  }
  return lit * 0.25;
}

float sampleCsmShadow(
  sampler2D shadowMap,
  vec3 worldPos,
  vec3 geomN,
  float normalBias,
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
  float s0 = sampleCsmAtlasCascade(
    shadowMap, csmMatrices[c], worldPos, geomN, normalBias, c, bias, ndotl, pcfEnabled
  );
  if (c + 1 < cascadeCount && blendFrac > 0.001) {
    float splitEnd = c == 0 ? csmSplits.x : (c == 1 ? csmSplits.y : csmSplits.z);
    float prevEnd = c == 0 ? 0.0 : (c == 1 ? csmSplits.x : csmSplits.y);
    float band = max((splitEnd - prevEnd) * blendFrac, 0.35);
    float t = clamp((viewZ - (splitEnd - band)) / band, 0.0, 1.0);
    if (t > 0.001) {
      float s1 = sampleCsmAtlasCascade(
        shadowMap, csmMatrices[c + 1], worldPos, geomN, normalBias, c + 1, bias, ndotl, pcfEnabled
      );
      return mix(s0, s1, t);
    }
  }
  return s0;
}
`;

export const OUTPUT_ENCODING_CHUNK = `
vec3 toneMapReinhard(vec3 x) {
  vec3 c = max(x, vec3(0.0));
  return c / (c + vec3(1.0));
}

vec3 toneMapAces(vec3 x) {
  const float a = 2.51;
  const float b = 0.03;
  const float c = 2.43;
  const float d = 0.59;
  const float e = 0.14;
  // G009: clamp extreme HDR before quadratic evaluation to prevent float32 Inf/Inf NaN.
  vec3 v = min(max(x, vec3(0.0)), vec3(65504.0));
  return clamp((v * (a * v + b)) / (v * (c * v + d) + e), 0.0, 1.0);
}

vec3 agxDefaultContrastApprox(vec3 x) {
  vec3 x2 = x * x;
  vec3 x4 = x2 * x2;
  return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
}

vec3 toneMapAgx(vec3 color) {
  const mat3 agxInset = mat3(
    0.842479062253094, 0.0423282422610123, 0.0423756549057051,
    0.0784335999999992, 0.878468636469772, 0.0784336,
    0.0792237451477643, 0.0791661274605434, 0.879142973793104
  );
  const mat3 agxOutset = mat3(
    1.19687900512017, -0.0528968517574562, -0.0529716355144438,
    -0.0980208811401368, 1.15190312990417, -0.0980434501171241,
    -0.0990297440797205, -0.0989611768448433, 1.15107367264116
  );
  vec3 val = agxInset * min(max(color, vec3(0.0)), vec3(65504.0));
  val = clamp((log2(max(val, vec3(1e-10))) + 12.47393) / 16.499999, 0.0, 1.0);
  val = agxDefaultContrastApprox(val);
  val = agxOutset * val;
  return pow(clamp(val, 0.0, 1.0), vec3(2.2));
}

vec3 toneMapNeutral(vec3 color) {
  const float startCompression = 0.8 - 0.04;
  const float desaturation = 0.15;
  vec3 c = max(color, vec3(0.0));
  float x = min(c.r, min(c.g, c.b));
  float offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
  c -= offset;
  float peak = max(c.r, max(c.g, c.b));
  if (peak < startCompression) return c;
  float d = 1.0 - startCompression;
  float newPeak = 1.0 - d * d / (peak + d - startCompression);
  c *= newPeak / peak;
  float g = 1.0 - 1.0 / (desaturation * (peak - newPeak) + 1.0);
  return mix(c, vec3(newPeak), g);
}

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

vec3 applyToneMappingAndGamma(vec3 linearColor, int mode, float exposure, float gamma) {
  vec3 exposed = max(linearColor * exposure, vec3(0.0));
  vec3 mapped = exposed;
  if (mode == 1) {
    mapped = toneMapReinhard(exposed);
  } else if (mode == 2) {
    mapped = toneMapAces(exposed);
  } else if (mode == 3) {
    mapped = toneMapAgx(exposed);
  } else if (mode == 4) {
    mapped = toneMapNeutral(exposed);
  }
  if (abs(gamma - 2.2) < 0.01) {
    return linearToSrgb(mapped);
  }
  return pow(clamp(mapped, 0.0, 1.0), vec3(1.0 / max(gamma, 0.1)));
}
`;

export const PBR_BRDF_CHUNK = `
const float PI = 3.14159265359;

// URE-0020: twice the normal variance of a unit box pixel, capped in alpha².
float specularAlphaFloor(vec3 normal) {
  vec3 dx = dFdx(normal);
  vec3 dy = dFdy(normal);
  return sqrt(min((dot(dx, dx) + dot(dy, dy)) / 6.0, 0.01));
}

// C1 transition: alpha' = floor + alpha²/(4*floor) below 2*floor.
// Above that point the correction is zero. alpha >= 0.04² guards flat pixels.
float filterDirectRoughness(float r, float alphaFloor) {
  float a = r * r;
  float delta = max(2.0 * alphaFloor - a, 0.0);
  return sqrt(a + delta * delta / max(4.0 * alphaFloor, a));
}

float distributionGGX(float NdotH, float roughness) {
  float a = roughness * roughness;
  // G001: r >= 0.04. Factor 1-x² to avoid cancellation at the peak.
  float a2 = a * a;
  float x = clamp(NdotH, 0.0, 1.0);
  float denom = (1.0 - x) * (1.0 + x) + a2 * x * x;
  return a2 / (PI * denom * denom);
}

// G003: Heitz 2014 / glTF 2.0 height-correlated Smith GGX visibility V = G2 / (4*NdotV*NdotL).
float visibilitySmithGGX(float NdotV, float NdotL, float roughness) {
  float a = roughness * roughness;
  float a2 = a * a;
  float ggxV = NdotL * sqrt(NdotV * NdotV + a2 * (1.0 - NdotV) * (1.0 + NdotV));
  float ggxL = NdotV * sqrt(NdotL * NdotL + a2 * (1.0 - NdotL) * (1.0 + NdotL));
  return 0.5 / max(ggxV + ggxL, 1e-7);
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

vec3 specularDominantDir(vec3 n, vec3 r, float rough) {
  float s = clamp(1.0 - rough, 0.0, 1.0);
  return normalize(mix(n, r, s * (sqrt(s) + rough)));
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
  float vis = visibilitySmithGGX(NdotV, NdotL, roughness);
  vec3 F = fresnelSchlick(HdotV, F0);
  // G004/G005: glTF 2.0 dielectric-metallic blend keeps diffuse achromatic (F0 = 0.04).
  float fDiel = fresnelSchlick(HdotV, vec3(0.04)).r;

  vec3 specular = (D * vis) * F;
  float kD = (1.0 - fDiel) * (1.0 - metallic);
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
  float fDiel = fresnelSchlickRoughness(NdotV, vec3(0.04), roughness).r;
  float kD = (1.0 - fDiel) * (1.0 - metallic);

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
${GLSL_LATTICE_NOISE}

float evaluateWetPuddleMask(vec3 worldPos, vec3 N, float wetness, float puddleScale) {
  if (wetness <= 0.001) return 0.0;
  if (puddleScale <= 0.001) return wetness;
  vec2 p = worldPos.xz * puddleScale;
  float n = latticeNoise(p) * 0.62 + latticeNoise(p * 2.35 + vec2(4.1, -2.7)) * 0.28 + latticeNoise(p * 5.2) * 0.1;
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
  // G008: cancellation-free equivalent of 2*n*f / (f + n - (2*z - 1)*(f - n)).
  return (near * far) / max(far * (1.0 - depthBuf) + near * depthBuf, 1e-6);
}
`;

export { WORLD_OVERLAY_CHUNK } from './world-overlay-chunk';
