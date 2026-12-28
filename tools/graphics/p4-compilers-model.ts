// P4 Shader Compiler Evaluation Model:
// - Unified G001-G009 Float64 reference & sample grid (8 modes x 32 samples = 256 points)
// - Hand-written GLSL 300 es & WGSL baselines for Workload A (math) & Workload B (PBR material)
// - Schema & acceptance validator for offline replay (checkP4Report)

export const P4_SCHEMA_VERSION = 1;
export const MATH_WIDTH = 32;
export const MATH_MODES = [
  'G001-ggx',
  'G002-fresnel',
  'G003-smith',
  'G004-G005-pbr',
  'G006-srgb',
  'G007-normal-matrix',
  'G008-depth',
  'G009-tonemap',
] as const;

const PI = Math.PI;

function clamp(x: number, lo: number, hi: number): number {
  return Math.min(Math.max(x, lo), hi);
}

function at<T>(arr: readonly T[] | Float32Array | Float64Array, i: number): T {
  const v = arr[i];
  if (v === undefined) throw new RangeError(`index out of bounds: ${i}`);
  return v as T;
}

function distributionGGX64(ndoth: number, r: number): number {
  const a = r * r;
  const a2 = a * a;
  const x = clamp(ndoth, 0, 1);
  const denom = (1 - x) * (1 + x) + a2 * x * x;
  return a2 / (PI * denom * denom);
}

function fresnelSchlick64(cosTheta: number, f0: number): number {
  const t = clamp(1 - cosTheta, 0, 1);
  const t2 = t * t;
  return f0 + (1 - f0) * (t2 * t2 * t);
}

function visibilitySmithGGX64(nv: number, nl: number, r: number): number {
  const a = r * r;
  const a2 = a * a;
  const ggxV = nl * Math.sqrt(nv * nv + a2 * (1 - nv) * (1 + nv));
  const ggxL = nv * Math.sqrt(nl * nl + a2 * (1 - nl) * (1 + nl));
  return 0.5 / Math.max(ggxV + ggxL, 1e-7);
}

function directPbrRed64(cosV: number, cosL: number, r: number): number {
  const cv = clamp(cosV, 0.05, 0.999);
  const cl = clamp(cosL, 0.05, 0.999);
  const vx = Math.sqrt(Math.max(1 - cv * cv, 0));
  const lx = -Math.sqrt(Math.max(1 - cl * cl, 0));
  const hx = vx + lx;
  const hz = cv + cl;
  const hLen = Math.hypot(hx, hz);
  const nh = Math.max(hz / hLen, 0);
  const hv = Math.max((hx * vx + hz * cv) / hLen, 0);
  const albedoR = 0.85;
  const metallic = 0.5;
  const f0R = 0.04 * (1 - metallic) + albedoR * metallic;
  const D = distributionGGX64(nh, r);
  const Vis = visibilitySmithGGX64(cv, cl, r);
  const F = fresnelSchlick64(hv, f0R);
  const fDiel = fresnelSchlick64(hv, 0.04);
  const spec = D * Vis * F;
  const diff = ((1 - fDiel) * (1 - metallic) * albedoR) / PI;
  return (diff + spec) * cl;
}

function linearToSrgb64(x: number): number {
  const c = clamp(x, 0, 1);
  return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}

function srgbToLinear64(x: number): number {
  const c = clamp(x, 0, 1);
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function normalShearX64(shear: number): number {
  // M = [[2, shear, 0], [0, 0.5, 0], [0, 0, 1]] (column-major c0=(2,0,0), c1=(shear,0.5,0), c2=(0,0,1))
  // det = 1, inverse-transpose columns: r0=(0.5,-shear,0), r1=(0,2,0), r2=(0,0,1)
  const nLen = Math.hypot(0.5, 0.7, 0.5);
  const nx = 0.5 / nLen;
  const ny = 0.7 / nLen;
  const nz = 0.5 / nLen;
  const tx = 0.5 * nx;
  const ty = -shear * nx + 2 * ny;
  const tz = nz;
  return tx / Math.hypot(tx, ty, tz);
}

function linearizeDepth64(d: number, near: number, far: number): number {
  return (near * far) / Math.max(far * (1 - d) + near * d, 1e-6);
}

function toneMapReinhard64(x: number): number {
  const c = Math.min(Math.max(x, 0), 65504);
  return c / (c + 1);
}

function toneMapAces64(x: number): number {
  const c = Math.min(Math.max(x, 0), 65504);
  return clamp((c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14), 0, 1);
}

export interface MathGrid {
  width: number;
  height: number;
  rgba: Float32Array;
  expected: Float64Array;
}

export function buildMathGrid(): MathGrid {
  const height = MATH_MODES.length;
  const width = MATH_WIDTH;
  const rgba = new Float32Array(width * height * 4);
  const expected = new Float64Array(width * height);

  const f32 = Math.fround;
  const set = (
    row: number,
    col: number,
    x: number,
    y: number,
    z: number,
    w: number,
    fn: (fx: number, fy: number, fz: number) => number,
  ) => {
    const idx = row * width + col;
    const fx = f32(x);
    const fy = f32(y);
    const fz = f32(z);
    const fw = f32(w);
    rgba[idx * 4] = fx;
    rgba[idx * 4 + 1] = fy;
    rgba[idx * 4 + 2] = fz;
    rgba[idx * 4 + 3] = fw;
    expected[idx] = fn(fx, fy, fz);
  };

  for (let i = 0; i < width; i++) {
    const t = i / (width - 1);
    // Row 0: G001 GGX
    const ndh = i < 4 ? at([0.0, 0.5, 0.99, 0.9999], i) : 0.1 + 0.899 * t;
    const r0 = at([0.04, 0.1, 0.25, 0.5, 1.0], i % 5);
    set(0, i, ndh, r0, 0, 0, (fx, fy) => distributionGGX64(fx, fy));

    // Row 1: G002 Fresnel
    const ct = t;
    const f0 = at([0.04, 0.56, 0.95, 1.0], i % 4);
    set(1, i, ct, f0, 0, 0, (fx, fy) => fresnelSchlick64(fx, fy));

    // Row 2: G003 Smith
    const nv = 0.01 + 0.99 * t;
    const nl = 0.05 + (0.95 * ((i * 7) % width)) / (width - 1);
    const r2 = at([0.04, 0.15, 0.29, 0.5, 1.0], i % 5);
    set(2, i, nv, nl, r2, 0, (fx, fy, fz) => visibilitySmithGGX64(fx, fy, fz));

    // Row 3: G004+G005 Direct PBR (brass metallic=0.5)
    const cv = 0.1 + 0.88 * t;
    const cl = 0.15 + (0.83 * ((i * 5 + 3) % width)) / (width - 1);
    const r3 = at([0.15, 0.25, 0.4, 0.65, 0.95], i % 5);
    set(3, i, cv, cl, r3, 0, (fx, fy, fz) => directPbrRed64(fx, fy, fz));

    // Row 4: G006 sRGB encode (i<16) / decode (i>=16), including threshold neighbors
    if (i < 16) {
      const vals = [
        0, 0.0005, 0.0031308, 0.003131, 0.01, 0.05, 0.1, 0.18, 0.25, 0.4, 0.5, 0.65, 0.8, 0.9, 0.98,
        1.0,
      ];
      const v = at(vals, i);
      set(4, i, v, 0, 0, 0, (fx) => linearToSrgb64(fx));
    } else {
      const vals = [
        0, 0.01, 0.04044, 0.04045, 0.04046, 0.08, 0.15, 0.25, 0.35, 0.5, 0.6, 0.7, 0.8, 0.9, 0.97,
        1.0,
      ];
      const v = at(vals, i - 16);
      set(4, i, v, 1, 0, 0, (fx) => srgbToLinear64(fx));
    }

    // Row 5: G007 Normal matrix shear
    const shear = -3.0 + 6.0 * t;
    set(5, i, shear, 0, 0, 0, (fx) => normalShearX64(fx));

    // Row 6: G008 Depth linearization (wide range 0.1..2000)
    const d = i === width - 1 ? 1.0 : i === 0 ? 0.0 : 1 - Math.pow(10, -4 * t);
    set(6, i, d, 0.1, 2000.0, 0, (fx, fy, fz) => linearizeDepth64(fx, fy, fz));

    // Row 7: G009 Tonemap Reinhard (i<16) / ACES (i>=16) including 1e20 overflow guard
    const hdr = at(
      [0, 0.05, 0.18, 0.5, 1, 2, 5, 10, 25, 50, 100, 500, 1000, 10000, 65504, 1e20],
      i % 16,
    );
    if (i < 16) {
      set(7, i, hdr, 0, 0, 0, (fx) => toneMapReinhard64(fx));
    } else {
      set(7, i, hdr, 1, 0, 0, (fx) => toneMapAces64(fx));
    }
  }
  return { width, height, rgba, expected };
}

export interface ModeErrorSummary {
  mode: string;
  maxAbs: number;
  maxRel: number;
  nonFinite: number;
}

export function evaluateMathOutputs(
  values: Float32Array,
  expected: Float64Array,
): {
  modes: ModeErrorSummary[];
  worstAbs: number;
  worstRel: number;
  nonFinite: number;
} {
  const modes: ModeErrorSummary[] = [];
  let worstAbs = 0;
  let worstRel = 0;
  let totalNonFinite = 0;
  for (let row = 0; row < MATH_MODES.length; row++) {
    let maxAbs = 0;
    let maxRel = 0;
    let nonFinite = 0;
    for (let col = 0; col < MATH_WIDTH; col++) {
      const idx = row * MATH_WIDTH + col;
      const got = at<number>(values, idx);
      const exp = at<number>(expected, idx);
      if (!Number.isFinite(got)) {
        nonFinite++;
        continue;
      }
      const absErr = Math.abs(got - exp);
      const relErr = absErr / Math.max(Math.abs(exp), 1e-6);
      if (absErr > maxAbs) maxAbs = absErr;
      if (relErr > maxRel) maxRel = relErr;
    }
    modes.push({ mode: at(MATH_MODES, row), maxAbs, maxRel, nonFinite });
    if (maxAbs > worstAbs) worstAbs = maxAbs;
    if (maxRel > worstRel) worstRel = maxRel;
    totalNonFinite += nonFinite;
  }
  return { modes, worstAbs, worstRel, nonFinite: totalNonFinite };
}

export const HANDWRITTEN_MATH_GLSL_VS = `#version 300 es
void main() {
  gl_Position = vec4(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0, 0.0, 1.0);
}`;

export const HANDWRITTEN_MATH_GLSL_FS = `#version 300 es
precision highp float;
precision highp int;
const float PI = 3.14159265359;
uniform highp sampler2D samples;
layout(location = 0) out vec4 outColor;

float distributionGGX(float NdotH, float roughness) {
  float a = roughness * roughness;
  float a2 = a * a;
  float x = clamp(NdotH, 0.0, 1.0);
  float denom = (1.0 - x) * (1.0 + x) + a2 * x * x;
  return a2 / (PI * denom * denom);
}
vec3 fresnelSchlick(float cosTheta, vec3 f0) {
  float t = clamp(1.0 - cosTheta, 0.0, 1.0);
  float t2 = t * t;
  return f0 + (vec3(1.0) - f0) * (t2 * t2 * t);
}
float visibilitySmithGGX(float NdotV, float NdotL, float roughness) {
  float a = roughness * roughness;
  float a2 = a * a;
  float ggxV = NdotL * sqrt(NdotV * NdotV + a2 * (1.0 - NdotV) * (1.0 + NdotV));
  float ggxL = NdotV * sqrt(NdotL * NdotL + a2 * (1.0 - NdotL) * (1.0 + NdotL));
  return 0.5 / max(ggxV + ggxL, 1e-7);
}
vec3 evaluateDirectPbr(vec3 N, vec3 V, vec3 L, vec3 albedo, float metallic, float roughness, vec3 radiance) {
  float NdotV = max(dot(N, V), 0.001);
  float NdotL = max(dot(N, L), 0.0);
  if (NdotL <= 0.0) return vec3(0.0);
  vec3 H = normalize(V + L);
  float NdotH = max(dot(N, H), 0.0);
  float HdotV = max(dot(H, V), 0.0);
  vec3 F0 = mix(vec3(0.04), albedo, metallic);
  float D = distributionGGX(NdotH, roughness);
  float Vis = visibilitySmithGGX(NdotV, NdotL, roughness);
  vec3 F = fresnelSchlick(HdotV, F0);
  float fDiel = fresnelSchlick(HdotV, vec3(0.04)).x;
  vec3 spec = (D * Vis) * F;
  vec3 diffuse = (1.0 - fDiel) * (1.0 - metallic) * albedo / PI;
  return (diffuse + spec) * radiance * NdotL;
}
float linearToSrgb1(float x) {
  float c = clamp(x, 0.0, 1.0);
  return c <= 0.0031308 ? c * 12.92 : 1.055 * pow(c, 1.0 / 2.4) - 0.055;
}
float srgbToLinear1(float x) {
  float c = clamp(x, 0.0, 1.0);
  return c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4);
}
mat3 normalMatrixFromMat3(mat3 m) {
  vec3 r0 = cross(m[1], m[2]);
  vec3 r1 = cross(m[2], m[0]);
  vec3 r2 = cross(m[0], m[1]);
  float det = dot(m[0], r0);
  if (abs(det) < 1e-12) return mat3(1.0);
  float invDet = 1.0 / det;
  return mat3(r0 * invDet, r1 * invDet, r2 * invDet);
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

void main() {
  ivec2 coord = ivec2(gl_FragCoord.xy);
  vec4 p = texelFetch(samples, coord, 0);
  int mode = coord.y;
  float outVal = 0.0;
  if (mode == 0) {
    outVal = distributionGGX(p.x, p.y);
  } else if (mode == 1) {
    outVal = fresnelSchlick(p.x, vec3(p.y)).x;
  } else if (mode == 2) {
    outVal = visibilitySmithGGX(p.x, p.y, p.z);
  } else if (mode == 3) {
    float cv = clamp(p.x, 0.05, 0.999);
    float cl = clamp(p.y, 0.05, 0.999);
    vec3 N = vec3(0.0, 0.0, 1.0);
    vec3 V = vec3(sqrt(max(1.0 - cv * cv, 0.0)), 0.0, cv);
    vec3 L = vec3(-sqrt(max(1.0 - cl * cl, 0.0)), 0.0, cl);
    outVal = evaluateDirectPbr(N, V, L, vec3(0.85, 0.62, 0.25), 0.5, p.z, vec3(1.0)).x;
  } else if (mode == 4) {
    outVal = p.y < 0.5 ? linearToSrgb1(p.x) : srgbToLinear1(p.x);
  } else if (mode == 5) {
    mat3 M = mat3(vec3(2.0, 0.0, 0.0), vec3(p.x, 0.5, 0.0), vec3(0.0, 0.0, 1.0));
    outVal = normalize(normalMatrixFromMat3(M) * normalize(vec3(0.5, 0.7, 0.5))).x;
  } else if (mode == 6) {
    outVal = linearizeDepth(p.x, p.y, p.z);
  } else {
    outVal = p.y < 0.5 ? toneMapReinhard1(p.x) : toneMapAces1(p.x);
  }
  outColor = vec4(outVal, 0.0, 0.0, 1.0);
}`;

export const HANDWRITTEN_PBR_GLSL_VS = `#version 300 es
precision highp float;
layout(std140) uniform MaterialUniforms {
  mat4 mvp;
  mat4 model;
  mat3 normalMat;
  vec4 cameraPos;
  vec4 lightDir;
  vec4 lightColor;
  vec4 material;
};
layout(location = 0) in vec3 aPosition;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aUv;
out vec3 vWorldPos;
out vec3 vWorldNormal;
out vec2 vUv;
void main() {
  vec4 wp = model * vec4(aPosition, 1.0);
  gl_Position = mvp * vec4(aPosition, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(normalMat * aNormal);
  vUv = aUv;
}`;

export const HANDWRITTEN_PBR_GLSL_FS = `#version 300 es
precision highp float;
const float PI = 3.14159265359;
layout(std140) uniform MaterialUniforms {
  mat4 mvp;
  mat4 model;
  mat3 normalMat;
  vec4 cameraPos;
  vec4 lightDir;
  vec4 lightColor;
  vec4 material;
};
uniform highp sampler2D baseTex;
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec2 vUv;
layout(location = 0) out vec4 outColor;

float specularAlphaFloor(vec3 normal) {
  vec3 dx = dFdx(normal);
  vec3 dy = dFdy(normal);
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
vec3 fresnelSchlick(float cosTheta, vec3 f0) {
  float t = clamp(1.0 - cosTheta, 0.0, 1.0);
  float t2 = t * t;
  return f0 + (vec3(1.0) - f0) * (t2 * t2 * t);
}
vec3 toneMapAces(vec3 x) {
  vec3 c = min(max(x, vec3(0.0)), vec3(65504.0));
  return clamp((c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14), vec3(0.0), vec3(1.0));
}
vec3 linearToSrgb(vec3 x) {
  vec3 c = clamp(x, vec3(0.0), vec3(1.0));
  vec3 lo = c * 12.92;
  vec3 hi = 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055;
  return mix(lo, hi, greaterThan(c, vec3(0.0031308)));
}
void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPos.xyz - vWorldPos);
  vec3 L = normalize(lightDir.xyz);
  vec3 albedo = texture(baseTex, vUv).rgb;
  float metallic = material.x;
  float alphaFloor = specularAlphaFloor(N);
  float roughness = filterDirectRoughness(max(material.y, 0.04), alphaFloor);
  float NdotV = max(dot(N, V), 0.001);
  float NdotL = max(dot(N, L), 0.0);
  vec3 color = albedo * material.w * (1.0 - metallic);
  if (NdotL > 0.0) {
    vec3 H = normalize(V + L);
    float NdotH = max(dot(N, H), 0.0);
    float HdotV = max(dot(H, V), 0.0);
    vec3 F0 = mix(vec3(0.04), albedo, metallic);
    float D = distributionGGX(NdotH, roughness);
    float Vis = visibilitySmithGGX(NdotV, NdotL, roughness);
    vec3 F = fresnelSchlick(HdotV, F0);
    float fDiel = fresnelSchlick(HdotV, vec3(0.04)).x;
    vec3 spec = (D * Vis) * F;
    vec3 diffuse = (1.0 - fDiel) * (1.0 - metallic) * albedo / PI;
    color += (diffuse + spec) * lightColor.rgb * lightColor.w * NdotL;
  }
  outColor = vec4(linearToSrgb(toneMapAces(color * material.z)), 1.0);
}`;
