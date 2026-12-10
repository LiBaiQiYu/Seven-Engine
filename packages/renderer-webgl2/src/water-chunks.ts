/**
 * Modular GLSL ES 3.00 fluid rendering chunks (ADR-0017):
 * - Whiteout multi-scale wave normal blending
 * - Smooth dual-scroll procedural meso/micro liquid normals
 * - Clean, sparse, curved organic sunlight caustics (no polygonal Voronoi spiderwebs or neon rainbows)
 * - Soft lacy seafoam noise & exact WebGL2 world-position depth reconstruction
 */

export const WATER_NOISE_AND_CAUSTICS_CHUNK = `
float valueNoiseWater(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = fract(sin(dot(i, vec2(127.1, 311.7))) * 43758.5453);
  float b = fract(sin(dot(i + vec2(1.0, 0.0), vec2(127.1, 311.7))) * 43758.5453);
  float c = fract(sin(dot(i + vec2(0.0, 1.0), vec2(127.1, 311.7))) * 43758.5453);
  float d = fract(sin(dot(i + vec2(1.0, 1.0), vec2(127.1, 311.7))) * 43758.5453);
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

vec3 blendNormalsWhiteout(vec3 nBase, vec3 nDetail) {
  return normalize(vec3(
    nBase.x * nDetail.y + nDetail.x * nBase.y,
    max(nBase.y * nDetail.y, 0.001),
    nBase.z * nDetail.y + nDetail.z * nBase.y
  ));
}

vec3 evaluateWaveLayerNormal(vec2 p, float t, float amp) {
  float a1 = dot(p, vec2(1.45, 0.95)) + t * 1.45;
  float a2 = dot(p, vec2(-1.1, 1.85)) - t * 1.15;
  float a3 = dot(p, vec2(2.3, -1.65)) + t * 1.85;
  float a4 = dot(p, vec2(-2.6, -1.25)) - t * 1.55;
  float dhx =
    cos(a1) * 1.45 * 0.34 +
    cos(a2) * (-1.1) * 0.28 +
    cos(a3) * 2.3 * 0.22 +
    cos(a4) * (-2.6) * 0.16;
  float dhz =
    cos(a1) * 0.95 * 0.34 +
    cos(a2) * 1.85 * 0.28 +
    cos(a3) * (-1.65) * 0.22 +
    cos(a4) * (-1.25) * 0.16;
  return normalize(vec3(-dhx * amp, 1.0, -dhz * amp));
}

vec3 evaluateDetailWaveNormal(
  vec2 xz,
  float time,
  float scaleA,
  float scaleB,
  vec2 scrollA,
  vec2 scrollB,
  float strength
) {
  vec3 nA = evaluateWaveLayerNormal(xz * scaleA + scrollA * time, time * 0.8, strength * 0.12);
  vec3 nB = evaluateWaveLayerNormal(xz * scaleB + scrollB * time, time * 1.2, strength * 0.08);
  return blendNormalsWhiteout(nA, nB);
}

// Soft, curved, sparse sunlit caustic filaments with wide clear water between ribbons
float organicCausticLayer(vec2 p, float time) {
  vec2 warp = vec2(
    sin(p.y * 1.25 + time * 0.8) * 0.42 + cos((p.x - p.y) * 0.85 - time * 0.55) * 0.24,
    cos(p.x * 1.18 - time * 0.72) * 0.42 + sin((p.x + p.y) * 0.9 + time * 0.6) * 0.24
  );
  vec2 q = p + warp;
  float w1 = abs(sin(q.x * 1.35 + sin(q.y * 1.15 + time * 0.65) * 0.82 + time * 0.48));
  float w2 = abs(sin(q.y * 1.42 - cos(q.x * 1.1 - time * 0.58) * 0.82 - time * 0.42));
  float f1 = pow(clamp(1.0 - w1, 0.0, 1.0), 4.6);
  float f2 = pow(clamp(1.0 - w2, 0.0, 1.0), 4.6);
  // Emphasize bright intersection glints with whisper-soft connecting threads -> clean & translucent
  float filaments = f1 * f2 * 1.45 + (f1 + f2) * 0.14;
  float breathe = smoothstep(0.26, 0.84, valueNoiseWater(p * 0.45 + vec2(time * 0.07, -time * 0.05)));
  return clamp(filaments * (0.28 + 0.72 * breathe), 0.0, 1.0);
}

vec3 evaluateChromaticCaustics(vec2 xz, float time, float scale) {
  vec2 p = xz * max(scale, 0.05);
  vec2 pFlow = p + vec2(time * 0.12, time * 0.08);
  // Subtle natural sunlit dispersion (no loud RGB rainbow halos)
  vec2 split = vec2(0.007, -0.005);
  float cR = organicCausticLayer(pFlow + split, time);
  float cG = organicCausticLayer(pFlow, time);
  float cB = organicCausticLayer(pFlow - split, time);
  return vec3(cR, cG, cB) * vec3(1.02, 1.0, 0.96);
}

float evaluateSeafoamNoise(vec2 xz, float scale, float time) {
  vec2 p = xz * max(scale, 0.05);
  float n1 = valueNoiseWater(p * 1.8 + vec2(time * 0.22, -time * 0.16));
  float n2 = valueNoiseWater(p * 4.2 + vec2(-time * 0.3, time * 0.25));
  float n3 = valueNoiseWater(p * 8.4 + vec2(time * 0.38, time * 0.32));
  float fbm = n1 * 0.52 + n2 * 0.31 + n3 * 0.17;
  return smoothstep(0.32, 0.84, fbm);
}

vec3 reconstructWorldPosFromDepth(vec2 uv, float depthBuf, mat4 invVP) {
  vec4 clip = vec4(uv * 2.0 - 1.0, depthBuf * 2.0 - 1.0, 1.0);
  vec4 worldH = invVP * clip;
  float w = abs(worldH.w) < 1e-5 ? 1e-5 : worldH.w;
  return worldH.xyz / w;
}
`;
