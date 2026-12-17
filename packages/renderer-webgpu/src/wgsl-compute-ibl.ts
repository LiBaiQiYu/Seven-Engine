/**
 * Production WebGPU Compute Shaders for HDR IBL GGX prefiltering and G003/G010 BRDF LUT (ADR-0094).
 */
export const WGSL_COMPUTE_IBL_PREFILTER = /* wgsl */ `
const PI : f32 = 3.14159265359;
const TWO_PI : f32 = 6.28318530718;

struct Params {
  srcWidth : u32,
  srcHeight : u32,
  faceSize : u32,
  sampleCount : u32,
  roughness : f32,
  _pad0 : f32,
  _pad1 : f32,
  _pad2 : f32,
};

@group(0) @binding(0) var<uniform> params : Params;
@group(0) @binding(1) var<storage, read> srcPixels : array<vec4<f32>>;
@group(0) @binding(2) var<storage, read_write> dstPixels : array<vec4<f32>>;

fn radicalInverseVdC(bitsIn : u32) -> f32 {
  var b = bitsIn;
  b = (b << 16u) | (b >> 16u);
  b = ((b & 0x55555555u) << 1u) | ((b & 0xAAAAAAAAu) >> 1u);
  b = ((b & 0x33333333u) << 2u) | ((b & 0xCCCCCCCCu) >> 2u);
  b = ((b & 0x0F0F0F0Fu) << 4u) | ((b & 0xF0F0F0F0u) >> 4u);
  b = ((b & 0x00FF00FFu) << 8u) | ((b & 0xFF00FF00u) >> 8u);
  return f32(b) * 2.3283064365386963e-10;
}

fn cubeFaceDirection(face : u32, u : f32, v : f32) -> vec3<f32> {
  var d : vec3<f32>;
  if (face == 0u) { d = vec3<f32>(1.0, -v, -u); }
  else if (face == 1u) { d = vec3<f32>(-1.0, -v, u); }
  else if (face == 2u) { d = vec3<f32>(u, 1.0, v); }
  else if (face == 3u) { d = vec3<f32>(u, -1.0, -v); }
  else if (face == 4u) { d = vec3<f32>(u, -v, 1.0); }
  else { d = vec3<f32>(-u, -v, -1.0); }
  return normalize(d);
}

fn sampleEquirect(dir : vec3<f32>) -> vec3<f32> {
  let w = i32(params.srcWidth);
  let h = i32(params.srcHeight);
  let u = atan2(dir.z, dir.x) / TWO_PI + 0.5;
  let v = acos(clamp(dir.y, -1.0, 1.0)) / PI;
  let fx = u * f32(w) - 0.5;
  let fy = v * f32(h) - 0.5;
  let ix = i32(floor(fx));
  let iy = i32(floor(fy));
  let x0 = ((ix % w) + w) % w;
  let x1 = (x0 + 1) % w;
  let y0 = clamp(iy, 0, h - 1);
  let y1 = clamp(y0 + 1, 0, h - 1);
  let tx = fx - floor(fx);
  let ty = clamp(fy - floor(fy), 0.0, 1.0);

  let c00 = srcPixels[u32(y0 * w + x0)].rgb;
  let c10 = srcPixels[u32(y0 * w + x1)].rgb;
  let c01 = srcPixels[u32(y1 * w + x0)].rgb;
  let c11 = srcPixels[u32(y1 * w + x1)].rgb;
  return c00 * ((1.0 - tx) * (1.0 - ty)) + c10 * (tx * (1.0 - ty)) + c01 * ((1.0 - tx) * ty) + c11 * (tx * ty);
}

@compute @workgroup_size(8, 8, 1)
fn cs_prefilter(@builtin(global_invocation_id) gid : vec3<u32>) {
  let size = params.faceSize;
  if (gid.x >= size || gid.y >= size || gid.z >= 6u) { return; }
  let u = (2.0 * (f32(gid.x) + 0.5)) / f32(size) - 1.0;
  let v = (2.0 * (f32(gid.y) + 0.5)) / f32(size) - 1.0;
  let N = cubeFaceDirection(gid.z, u, v);

  var color = vec3<f32>(0.0);
  if (params.roughness < 1e-4) {
    color = sampleEquirect(N);
  } else {
    let a = params.roughness * params.roughness;
    let a2 = a * a;
    let up = select(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, 1.0, 0.0), abs(N.y) < 0.999);
    let T = normalize(cross(up, N));
    let B = cross(N, T);
    var totalWeight = 0.0;
    let count = params.sampleCount;
    for (var i = 0u; i < count; i = i + 1u) {
      let xi1 = f32(i) / f32(count);
      let xi2 = radicalInverseVdC(i);
      let phi = TWO_PI * xi1;
      let cosTheta = sqrt((1.0 - xi2) / (1.0 + (a2 - 1.0) * xi2));
      let sinTheta = sqrt(max(0.0, 1.0 - cosTheta * cosTheta));
      let H = T * (sinTheta * cos(phi)) + B * (sinTheta * sin(phi)) + N * cosTheta;
      let nDotH = dot(N, H);
      let L = 2.0 * nDotH * H - N;
      let nDotL = dot(N, L);
      if (nDotL > 0.0) {
        color = color + sampleEquirect(L) * nDotL;
        totalWeight = totalWeight + nDotL;
      }
    }
    if (totalWeight > 0.0) { color = color / totalWeight; }
  }
  dstPixels[(gid.z * size * size) + (gid.y * size) + gid.x] = vec4<f32>(max(color, vec3<f32>(0.0)), 1.0);
}
`;

export const WGSL_COMPUTE_BRDF_LUT = /* wgsl */ `
const TWO_PI : f32 = 6.28318530718;

struct LutParams {
  size : u32,
  sampleCount : u32,
  _pad0 : u32,
  _pad1 : u32,
};

@group(0) @binding(0) var<uniform> params : LutParams;
@group(0) @binding(1) var<storage, read_write> dstLut : array<vec4<f32>>;

fn radicalInverseVdC(bitsIn : u32) -> f32 {
  var b = bitsIn;
  b = (b << 16u) | (b >> 16u);
  b = ((b & 0x55555555u) << 1u) | ((b & 0xAAAAAAAAu) >> 1u);
  b = ((b & 0x33333333u) << 2u) | ((b & 0xCCCCCCCCu) >> 2u);
  b = ((b & 0x0F0F0F0Fu) << 4u) | ((b & 0xF0F0F0F0u) >> 4u);
  b = ((b & 0x00FF00FFu) << 8u) | ((b & 0xFF00FF00u) >> 8u);
  return f32(b) * 2.3283064365386963e-10;
}

@compute @workgroup_size(8, 8, 1)
fn cs_brdf_lut(@builtin(global_invocation_id) gid : vec3<u32>) {
  let dim = params.size;
  if (gid.x >= dim || gid.y >= dim) { return; }
  let nDotV = max((f32(gid.x) + 0.5) / f32(dim), 1e-4);
  let roughness = max((f32(gid.y) + 0.5) / f32(dim), 1e-4);
  let a = roughness * roughness;
  let a2 = a * a;
  let vx = sqrt(max(0.0, 1.0 - nDotV * nDotV));
  let vz = nDotV;
  var scale = 0.0;
  var bias = 0.0;
  let count = params.sampleCount;
  for (var i = 0u; i < count; i = i + 1u) {
    let xi1 = f32(i) / f32(count);
    let xi2 = radicalInverseVdC(i);
    let phi = TWO_PI * xi1;
    let cosTheta = sqrt((1.0 - xi2) / (1.0 + (a2 - 1.0) * xi2));
    let sinTheta = sqrt(max(0.0, 1.0 - cosTheta * cosTheta));
    let hx = sinTheta * cos(phi);
    let hz = cosTheta;
    let vDotH = vx * hx + vz * hz;
    let lz = 2.0 * vDotH * hz - vz;
    if (lz > 0.0 && vDotH > 0.0) {
      let ggxV = lz * sqrt(nDotV * nDotV * (1.0 - a2) + a2);
      let ggxL = nDotV * sqrt(lz * lz * (1.0 - a2) + a2);
      let vSmith = 0.5 / max(ggxV + ggxL, 1e-7);
      let vis = (4.0 * vSmith * lz * vDotH) / max(hz, 1e-6);
      let t = max(0.0, 1.0 - vDotH);
      let t2 = t * t;
      let fc = t2 * t2 * t;
      scale = scale + (1.0 - fc) * vis;
      bias = bias + fc * vis;
    }
  }
  let inv = 1.0 / f32(count);
  dstLut[gid.y * dim + gid.x] = vec4<f32>(clamp(scale * inv, 0.0, 1.0), clamp(bias * inv, 0.0, 1.0), 0.0, 1.0);
}
`;
