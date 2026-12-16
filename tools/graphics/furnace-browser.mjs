import { PBR_FRAGMENT_SHADER } from '@ure/renderer-webgl2';
import { WGSL_PBR_SHADER } from '@ure/renderer-webgpu';
import { gpuSamples, sampleCount } from './furnace-model.ts';
import { glslDirectBrdf, wgslDirectBrdf } from './brdf-source.ts';
import { readFragments } from './fragment-readback.mjs';

function buildGlslHarness() {
  return `
${glslDirectBrdf(PBR_FRAGMENT_SHADER)}
float radicalInverseVdC(uint bits) {
  bits = (bits << 16u) | (bits >> 16u);
  bits = ((bits & 0x55555555u) << 1u) | ((bits & 0xAAAAAAAAu) >> 1u);
  bits = ((bits & 0x33333333u) << 2u) | ((bits & 0xCCCCCCCCu) >> 2u);
  bits = ((bits & 0x0F0F0F0Fu) << 4u) | ((bits & 0xF0F0F0F0u) >> 4u);
  bits = ((bits & 0x00FF00FFu) << 8u) | ((bits & 0xFF00FF00u) >> 8u);
  return float(bits) * 2.3283064365386963e-10;
}
float evalFurnace(float nvIn, float rPacked) {
  bool multi = rPacked > 1.5;
  float r = max(multi ? rPacked - 2.0 : rPacked, 0.04);
  float a = r * r;
  float a2 = max(a * a, 0.00000256);
  float nv = clamp(nvIn, 1e-4, 1.0);
  vec3 N = vec3(0.0, 0.0, 1.0);
  vec3 V = vec3(sqrt(max(1.0 - nv * nv, 0.0)), 0.0, nv);
  float sum = 0.0;
  for (uint i = 0u; i < ${sampleCount}u; i++) {
    float u1 = (float(i) + 0.5) / ${sampleCount}.0;
    float u2 = radicalInverseVdC(i);
    float phi = 6.28318530718 * u1;
    float cosTheta = sqrt(max((1.0 - u2) / (1.0 + (a2 - 1.0) * u2), 0.0));
    float sinTheta = sqrt(max(1.0 - cosTheta * cosTheta, 0.0));
    vec3 H = vec3(cos(phi) * sinTheta, sin(phi) * sinTheta, cosTheta);
    float vh = dot(V, H);
    if (vh <= 0.0) continue;
    vec3 L = 2.0 * vh * H - V;
    if (L.z <= 0.0) continue;
    // Call production evaluateDirectPbr with pure ideal conductor (metallic=1, F0=1, radiance=1).
    float lo = evaluateDirectPbr(N, V, L, vec3(1.0), vec3(1.0), 1.0, r, vec3(1.0)).r;
    vec3 Hp = normalize(V + L);
    float D = distributionGGX(max(Hp.z, 0.0), r);
    float pdf = max(D * max(Hp.z, 0.0) / max(4.0 * max(dot(V, Hp), 0.0), 1e-6), 1e-12);
    sum += lo / pdf;
  }
  float ess = sum / ${sampleCount}.0;
  // Turquin multi-scattering compensation for ideal conductor F0 = 1: f_ms = f_ss * (1 + (1 - ess) / ess).
  return multi ? ess * (1.0 + (1.0 - ess) / max(ess, 1e-4)) : ess;
}`;
}

function buildWgslHarness() {
  return `
${wgslDirectBrdf(WGSL_PBR_SHADER)}
fn radicalInverseVdC(bitsIn: u32) -> f32 {
  var bits = bitsIn;
  bits = (bits << 16u) | (bits >> 16u);
  bits = ((bits & 0x55555555u) << 1u) | ((bits & 0xAAAAAAAAu) >> 1u);
  bits = ((bits & 0x33333333u) << 2u) | ((bits & 0xCCCCCCCCu) >> 2u);
  bits = ((bits & 0x0F0F0F0Fu) << 4u) | ((bits & 0xF0F0F0F0u) >> 4u);
  bits = ((bits & 0x00FF00FFu) << 8u) | ((bits & 0xFF00FF00u) >> 8u);
  return f32(bits) * 2.3283064365386963e-10;
}
fn evalFurnace(nvIn: f32, rPacked: f32) -> f32 {
  let multi = rPacked > 1.5;
  let r = max(select(rPacked, rPacked - 2.0, multi), 0.04);
  let a = r * r;
  let a2 = max(a * a, 0.00000256);
  let nv = clamp(nvIn, 1e-4, 1.0);
  let n = vec3f(0.0, 0.0, 1.0);
  let v = vec3f(sqrt(max(1.0 - nv * nv, 0.0)), 0.0, nv);
  var sum = 0.0;
  for (var i = 0u; i < ${sampleCount}u; i++) {
    let u1 = (f32(i) + 0.5) / ${sampleCount}.0;
    let u2 = radicalInverseVdC(i);
    let phi = 6.28318530718 * u1;
    let cosTheta = sqrt(max((1.0 - u2) / (1.0 + (a2 - 1.0) * u2), 0.0));
    let sinTheta = sqrt(max(1.0 - cosTheta * cosTheta, 0.0));
    let h = vec3f(cos(phi) * sinTheta, sin(phi) * sinTheta, cosTheta);
    let vh = dot(v, h);
    if (vh <= 0.0) { continue; }
    let l = 2.0 * vh * h - v;
    if (l.z <= 0.0) { continue; }
    let lo = brdf(n, v, l, vec3f(1.0), 1.0, r, vec3f(1.0), vec3f(1.0)).r;
    let hp = normalize(v + l);
    let d = distributionGGX(max(hp.z, 0.0), r);
    let pdf = max(d * max(hp.z, 0.0) / max(4.0 * max(dot(v, hp), 0.0), 1e-6), 1e-12);
    sum += lo / pdf;
  }
  let ess = sum / ${sampleCount}.0;
  return select(ess, ess * (1.0 + (1.0 - ess) / max(ess, 1e-4)), multi);
}`;
}

export async function capture() {
  return readFragments(gpuSamples().pairs, 'directional-hemispherical-reflectance', {
    webgl2: () => ({
      snippet: buildGlslHarness(),
      expression: 'evalFurnace(p.x, p.y)',
    }),
    webgpu: () => ({
      snippet: buildWgslHarness(),
      expression: 'evalFurnace(p.x, p.y)',
    }),
  });
}
