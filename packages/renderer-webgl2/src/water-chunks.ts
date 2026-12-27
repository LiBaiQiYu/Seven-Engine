import { GLSL_LATTICE_NOISE } from './glsl-lattice-noise';

/**
 * Modular GLSL ES 3.00 physical liquid rendering chunks (ADR-0017 / ADR-0019):
 * - Whiteout multi-scale wave normal blending
 * - 3-octave asymmetric trochoidal meso/wind/capillary ripple normals with distance AA
 * - Physical isotropic GGX micro-facet solar sparkle BRDF
 * - Crisp organic sunlight caustics with subtle natural dispersion
 * - Porous lacy seafoam noise & exact WebGL2 world-position depth reconstruction
 */

export const WATER_NOISE_AND_CAUSTICS_CHUNK = `
${GLSL_LATTICE_NOISE}

vec3 blendNormalsWhiteout(vec3 nBase, vec3 nDetail) {
  return normalize(vec3(
    nBase.x * nDetail.y + nDetail.x * nBase.y,
    max(nBase.y * nDetail.y, 0.001),
    nBase.z * nDetail.y + nDetail.z * nBase.y
  ));
}

// Asymmetric trochoidal wave slope: sharper crests & flatter troughs eliminate sinusoidal jelly humps
float trochoidSlope(float phase) {
  return cos(phase + 0.36 * sin(phase)) * (1.0 + 0.36 * cos(phase));
}

vec3 evaluateWaveLayerNormal(vec2 p, float t, float amp) {
  float a1 = dot(p, vec2(1.38, 0.92)) + t * 1.52;
  float a2 = dot(p, vec2(-1.14, 1.76)) - t * 1.24;
  float a3 = dot(p, vec2(2.24, -1.58)) + t * 1.94;
  float a4 = dot(p, vec2(-2.52, -1.32)) - t * 1.68;
  float a5 = dot(p, vec2(0.68, 2.86)) + t * 2.25;
  float s1 = trochoidSlope(a1) * 0.28;
  float s2 = trochoidSlope(a2) * 0.24;
  float s3 = trochoidSlope(a3) * 0.20;
  float s4 = trochoidSlope(a4) * 0.16;
  float s5 = trochoidSlope(a5) * 0.12;
  float dhx = s1 * 1.38 + s2 * (-1.14) + s3 * 2.24 + s4 * (-2.52) + s5 * 0.68;
  float dhz = s1 * 0.92 + s2 * 1.76 + s3 * (-1.58) + s4 * (-1.32) + s5 * 2.86;
  return normalize(vec3(-dhx * amp, 1.0, -dhz * amp));
}

vec3 evaluateDetailWaveNormal(
  vec2 xz,
  float time,
  float scaleA,
  float scaleB,
  vec2 scrollA,
  vec2 scrollB,
  float strength,
  float camDist
) {
  // Large slow undulation -> medium ripples -> subtle capillary detail with distance AA.
  float fadeB = exp(-camDist * 0.016);
  float fadeC = exp(-camDist * 0.06);
  vec3 nA = evaluateWaveLayerNormal(xz * scaleA + scrollA * time, time * 0.72, strength * 0.125);
  vec3 nB = evaluateWaveLayerNormal(
    xz * scaleB + scrollB * time,
    time * 1.16,
    strength * 0.08 * (0.28 + 0.72 * fadeB)
  );
  vec3 nC = evaluateWaveLayerNormal(
    xz * (scaleB * 2.45) + (scrollA * 1.4 - scrollB * 0.9) * time,
    time * 1.72,
    strength * 0.042 * fadeC
  );
  return blendNormalsWhiteout(blendNormalsWhiteout(nA, nB), nC);
}

// Vlachos dual-phase flow-map advection for river ripples & normal-map streamlines (ADR-0136).
vec3 evaluateDualPhaseFlowNormal(
  vec2 xz, float time, vec2 flowVec, float cycle,
  float scaleA, float scaleB, vec2 scrollA, vec2 scrollB, float strength, float camDist
) {
  float jitter = latticeNoise(xz * 0.22) * 0.28;
  float invC = 1.0 / max(cycle, 0.5);
  float p0 = fract(time * invC + jitter);
  float p1 = fract(time * invC + 0.5 + jitter);
  float w0 = abs(1.0 - 2.0 * p0);
  vec3 n0 = evaluateDetailWaveNormal(xz - flowVec * ((p0 - 0.5) * cycle), time, scaleA, scaleB, scrollA * 0.35, scrollB * 0.35, strength, camDist);
  vec3 n1 = evaluateDetailWaveNormal(xz - flowVec * ((p1 - 0.5) * cycle) + vec2(1.37, 2.61), time, scaleA, scaleB, scrollA * 0.35, scrollB * 0.35, strength, camDist);
  float invGain = inversesqrt(max(w0 * w0 + (1.0 - w0) * (1.0 - w0), 0.5));
  vec2 bxz = mix(n1.xz, n0.xz, w0) * invGain;
  return normalize(vec3(bxz.x, max(mix(n1.y, n0.y, w0), 0.25), bxz.y));
}

vec3 sampleFlowAdvectedNormalMap(
  sampler2D normalMap, vec2 xz, float scaleA, vec2 scrollA, vec2 scrollB,
  float time, vec2 flowVec, float cycle, bool useFlow
) {
  vec2 baseUvA = xz * (scaleA * 0.35);
  mat2 rot = mat2(0.883, 0.469, -0.469, 0.883);
  vec2 baseUvB = (rot * xz) * (scaleA * 0.54) + vec2(0.37, 0.61);
  if (useFlow) {
    float jitter = latticeNoise(xz * 0.2) * 0.26;
    float p0 = fract(time / cycle + jitter);
    float p1 = fract(time / cycle + 0.5 + jitter);
    float w0 = abs(1.0 - 2.0 * p0);
    vec2 adv0 = flowVec * (scaleA * 0.35) * ((p0 - 0.5) * cycle);
    vec2 adv1 = flowVec * (scaleA * 0.35) * ((p1 - 0.5) * cycle);
    vec3 n0 = texture(normalMap, baseUvA - adv0).xyz * 2.0 - 1.0;
    vec3 n1 = texture(normalMap, baseUvA - adv1 + vec2(0.41, 0.63)).xyz * 2.0 - 1.0;
    vec3 nB0 = texture(normalMap, baseUvB - (rot * adv0) * 1.15).xyz * 2.0 - 1.0;
    vec3 nB1 = texture(normalMap, baseUvB - (rot * adv1) * 1.15 + vec2(0.29, 0.71)).xyz * 2.0 - 1.0;
    vec3 mapNA = mix(n1, n0, w0);
    vec3 mapNB = mix(nB1, nB0, w0);
    float invGain = inversesqrt(max(w0 * w0 + (1.0 - w0) * (1.0 - w0), 0.5));
    vec3 outN = normalize(vec3(
      (mapNA.xy * 0.64 + mapNB.xy * 0.36) * invGain,
      max(mapNA.z * mapNB.z, 0.05)
    ));
    outN.xy *= min(1.0, 0.82 / max(length(outN.xy), 1e-4));
    outN = normalize(outN);
    return outN * 0.5 + 0.5;
  }
  vec3 nA = texture(normalMap, baseUvA + scrollA * time * 0.25).xyz * 2.0 - 1.0;
  vec3 nB = texture(normalMap, baseUvB + scrollB * time * 0.32).xyz * 2.0 - 1.0;
  vec3 outN = normalize(vec3(nA.xy * 0.64 + nB.xy * 0.36, max(nA.z * nB.z, 0.05)));
  outN.xy *= min(1.0, 0.82 / max(length(outN.xy), 1e-4));
  outN = normalize(outN);
  return outN * 0.5 + 0.5;
}

// Physical isotropic GGX micro-facet solar sparkle (crisp liquid sun glints, zero broad jelly sheen)
float evaluateWaterSpecularGGX(vec3 N, vec3 V, vec3 L, float roughness) {
  vec3 H = normalize(V + L);
  float NdotV = max(dot(N, V), 0.001);
  float NdotL = max(dot(N, L), 0.0);
  float NdotH = max(dot(N, H), 0.0);
  float a = max(roughness * roughness, 0.0005);
  float a2 = a * a;
  float denom = NdotH * NdotH * (a2 - 1.0) + 1.0;
  float D = a2 / (3.14159265 * denom * denom + 1e-6);
  float k = (roughness + 1.0) * (roughness + 1.0) * 0.125;
  float gv = NdotV / (NdotV * (1.0 - k) + k);
  float gl = NdotL / (NdotL * (1.0 - k) + k);
  return min((D * gv * gl) / max(4.0 * NdotV * NdotL + 1e-4, 1e-4), 32.0) * NdotL;
}

// Schlick Fresnel for dielectric water: F0 ≈ 0.02 normal incidence, approaching 1 at grazing.
float waterFresnelSchlick(float cosTheta, float f0) {
  float c = clamp(1.0 - cosTheta, 0.0, 1.0);
  float c2 = c * c;
  return f0 + (1.0 - f0) * c2 * c2 * c;
}

// Energy-conserving water specular lobe: Cook-Torrance GGX weighted by Fresnel F(V·H).
float evaluateWaterSpecularFresnelGGX(vec3 N, vec3 V, vec3 L, float roughness, float f0) {
  vec3 H = normalize(V + L);
  float voh = max(dot(V, H), 0.0);
  return evaluateWaterSpecularGGX(N, V, L, roughness) * waterFresnelSchlick(voh, f0);
}

// Crisp dual-interference sunlit caustic network (luminous ribbons with open clear troughs)
float organicCausticLayer(vec2 p, float time) {
  vec2 warp = vec2(
    sin(p.y * 1.38 + time * 0.86) * 0.45 + cos((p.x - p.y) * 0.92 - time * 0.56) * 0.25,
    cos(p.x * 1.28 - time * 0.78) * 0.45 + sin((p.x + p.y) * 0.96 + time * 0.64) * 0.25
  );
  vec2 q = p + warp;
  float w1 = abs(sin(q.x * 1.42 + sin(q.y * 1.22 + time * 0.72) * 0.86 + time * 0.48));
  float w2 = abs(sin(q.y * 1.48 - cos(q.x * 1.18 - time * 0.62) * 0.86 - time * 0.44));
  float f1 = pow(clamp(1.0 - w1, 0.0, 1.0), 3.2);
  float f2 = pow(clamp(1.0 - w2, 0.0, 1.0), 3.2);
  float filaments = f1 * f2 * 2.4 + (f1 + f2) * 0.36;
  float breathe = smoothstep(0.18, 0.82, latticeNoise(p * 0.46 + vec2(time * 0.06, -time * 0.05)));
  return clamp(filaments * (0.42 + 0.58 * breathe), 0.0, 1.25);
}

vec3 evaluateChromaticCaustics(vec2 xz, float time, float scale) {
  vec2 p = xz * max(scale, 0.05);
  vec2 pFlow = p + vec2(time * 0.11, time * 0.075);
  vec2 split = vec2(0.004, -0.003);
  float cR = organicCausticLayer(pFlow + split, time);
  float cG = organicCausticLayer(pFlow, time);
  float cB = organicCausticLayer(pFlow - split, time);
  return vec3(cR, cG, cB) * vec3(1.03, 1.0, 0.95);
}

// Porous, aerated cellular seafoam lace (breaks up solid white bands into organic bubbles)
float evaluateSeafoamNoise(vec2 xz, float scale, float time) {
  vec2 p = xz * max(scale, 0.05);
  float n1 = latticeNoise(p * 2.1 + vec2(time * 0.20, -time * 0.14));
  float n2 = latticeNoise(p * 5.2 + vec2(-time * 0.28, time * 0.24));
  float n3 = latticeNoise(p * 11.4 + vec2(time * 0.36, time * 0.30));
  float fbm = n1 * 0.44 + n2 * 0.34 + n3 * 0.22;
  float pores = smoothstep(0.28, 0.72, n3);
  return smoothstep(0.36, 0.84, fbm) * (0.45 + 0.55 * pores);
}

vec3 reconstructWorldPosFromDepth(vec2 uv, float depthBuf, mat4 invVP) {
  vec4 clip = vec4(uv * 2.0 - 1.0, depthBuf * 2.0 - 1.0, 1.0);
  vec4 worldH = invVP * clip;
  float w = abs(worldH.w) < 1e-5 ? 1e-5 : worldH.w;
  return worldH.xyz / w;
}
`;
