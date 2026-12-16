// P4 Workload A: Unified G001-G009 PBR & color math core in canonical WGSL.
// Compiled natively on WebGPU and transpiled to GLSL ES 3.00 via Naga.

const PI: f32 = 3.14159265359;

@group(0) @binding(0) var samples: texture_2d<f32>;

fn distributionGGX(NdotH: f32, roughness: f32) -> f32 {
  let a = roughness * roughness;
  let a2 = a * a;
  let x = clamp(NdotH, 0.0, 1.0);
  let denom = (1.0 - x) * (1.0 + x) + a2 * x * x;
  return a2 / (PI * denom * denom);
}

fn fresnelSchlick(cosTheta: f32, f0: vec3<f32>) -> vec3<f32> {
  let t = clamp(1.0 - cosTheta, 0.0, 1.0);
  let t2 = t * t;
  return f0 + (vec3<f32>(1.0) - f0) * (t2 * t2 * t);
}

fn visibilitySmithGGX(NdotV: f32, NdotL: f32, roughness: f32) -> f32 {
  let a = roughness * roughness;
  let a2 = a * a;
  let ggxV = NdotL * sqrt(NdotV * NdotV + a2 * (1.0 - NdotV) * (1.0 + NdotV));
  let ggxL = NdotV * sqrt(NdotL * NdotL + a2 * (1.0 - NdotL) * (1.0 + NdotL));
  return 0.5 / max(ggxV + ggxL, 1e-7);
}

fn evaluateDirectPbr(
  N: vec3<f32>,
  V: vec3<f32>,
  L: vec3<f32>,
  albedo: vec3<f32>,
  metallic: f32,
  roughness: f32,
  radiance: vec3<f32>,
) -> vec3<f32> {
  let NdotV = max(dot(N, V), 0.001);
  let NdotL = max(dot(N, L), 0.0);
  if (NdotL <= 0.0) {
    return vec3<f32>(0.0);
  }
  let H = normalize(V + L);
  let NdotH = max(dot(N, H), 0.0);
  let HdotV = max(dot(H, V), 0.0);
  let F0 = mix(vec3<f32>(0.04), albedo, metallic);
  let D = distributionGGX(NdotH, roughness);
  let Vis = visibilitySmithGGX(NdotV, NdotL, roughness);
  let F = fresnelSchlick(HdotV, F0);
  let fDiel = fresnelSchlick(HdotV, vec3<f32>(0.04)).x;
  let spec = (D * Vis) * F;
  let diffuse = (1.0 - fDiel) * (1.0 - metallic) * albedo / PI;
  return (diffuse + spec) * radiance * NdotL;
}

fn linearToSrgb1(x: f32) -> f32 {
  let c = clamp(x, 0.0, 1.0);
  if (c <= 0.0031308) {
    return c * 12.92;
  }
  return 1.055 * pow(c, 1.0 / 2.4) - 0.055;
}

fn srgbToLinear1(x: f32) -> f32 {
  let c = clamp(x, 0.0, 1.0);
  if (c <= 0.04045) {
    return c / 12.92;
  }
  return pow((c + 0.055) / 1.055, 2.4);
}

fn normalMatrixFromMat3(m: mat3x3<f32>) -> mat3x3<f32> {
  let c0 = m[0];
  let c1 = m[1];
  let c2 = m[2];
  let r0 = cross(c1, c2);
  let r1 = cross(c2, c0);
  let r2 = cross(c0, c1);
  let det = dot(c0, r0);
  if (abs(det) < 1e-12) {
    return mat3x3<f32>(
      vec3<f32>(1.0, 0.0, 0.0),
      vec3<f32>(0.0, 1.0, 0.0),
      vec3<f32>(0.0, 0.0, 1.0),
    );
  }
  let invDet = 1.0 / det;
  return mat3x3<f32>(r0 * invDet, r1 * invDet, r2 * invDet);
}

fn linearizeDepth(depth: f32, near: f32, far: f32) -> f32 {
  return (near * far) / max(far * (1.0 - depth) + near * depth, 1e-6);
}

fn toneMapReinhard1(x: f32) -> f32 {
  let c = min(max(x, 0.0), 65504.0);
  return c / (c + 1.0);
}

fn toneMapAces1(x: f32) -> f32 {
  let c = min(max(x, 0.0), 65504.0);
  return clamp((c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14), 0.0, 1.0);
}

@vertex
fn vs_main(@builtin(vertex_index) vid: u32) -> @builtin(position) vec4<f32> {
  let x = select(-1.0, 3.0, vid == 1u);
  let y = select(-1.0, 3.0, vid == 2u);
  return vec4<f32>(x, y, 0.0, 1.0);
}

@fragment
fn fs_main(@builtin(position) pos: vec4<f32>) -> @location(0) vec4<f32> {
  let coord = vec2<i32>(i32(pos.x), i32(pos.y));
  let p = textureLoad(samples, coord, 0);
  let mode = coord.y;
  var outVal: f32 = 0.0;
  if (mode == 0) {
    // G001 GGX: p.x = NdotH, p.y = roughness
    outVal = distributionGGX(p.x, p.y);
  } else if (mode == 1) {
    // G002 Fresnel: p.x = cosTheta, p.y = F0
    outVal = fresnelSchlick(p.x, vec3<f32>(p.y)).x;
  } else if (mode == 2) {
    // G003 Smith: p.x = NdotV, p.y = NdotL, p.z = roughness
    outVal = visibilitySmithGGX(p.x, p.y, p.z);
  } else if (mode == 3) {
    // G004+G005 Direct PBR (brass metallic=0.5): p.x = cosV, p.y = cosL, p.z = roughness
    let cv = clamp(p.x, 0.05, 0.999);
    let cl = clamp(p.y, 0.05, 0.999);
    let N = vec3<f32>(0.0, 0.0, 1.0);
    let V = vec3<f32>(sqrt(max(1.0 - cv * cv, 0.0)), 0.0, cv);
    let L = vec3<f32>(-sqrt(max(1.0 - cl * cl, 0.0)), 0.0, cl);
    let c = evaluateDirectPbr(N, V, L, vec3<f32>(0.85, 0.62, 0.25), 0.5, p.z, vec3<f32>(1.0));
    outVal = c.x;
  } else if (mode == 4) {
    // G006 sRGB encode/decode: p.x = val, p.y < 0.5 -> encode else decode
    if (p.y < 0.5) {
      outVal = linearToSrgb1(p.x);
    } else {
      outVal = srgbToLinear1(p.x);
    }
  } else if (mode == 5) {
    // G007 Normal matrix shear: M = [[2, p.x, 0], [0, 0.5, 0], [0, 0, 1]], n = normalize(0.5, 0.7, 0.5)
    let M = mat3x3<f32>(
      vec3<f32>(2.0, 0.0, 0.0),
      vec3<f32>(p.x, 0.5, 0.0),
      vec3<f32>(0.0, 0.0, 1.0),
    );
    let nm = normalMatrixFromMat3(M);
    let t = normalize(nm * normalize(vec3<f32>(0.5, 0.7, 0.5)));
    outVal = t.x;
  } else if (mode == 6) {
    // G008 Depth linearization: p.x = depth, p.y = near, p.z = far
    outVal = linearizeDepth(p.x, p.y, p.z);
  } else {
    // G009 Tonemap: p.x = hdr, p.y < 0.5 -> Reinhard else ACES
    if (p.y < 0.5) {
      outVal = toneMapReinhard1(p.x);
    } else {
      outVal = toneMapAces1(p.x);
    }
  }
  return vec4<f32>(outVal, 0.0, 0.0, 1.0);
}
