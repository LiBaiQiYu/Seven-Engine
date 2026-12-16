// P4 Workload B: Real-world Textured + UBO PBR Material (Vertex + Fragment) in canonical WGSL.

const PI: f32 = 3.14159265359;

struct MaterialUniforms {
  mvp: mat4x4<f32>,
  model: mat4x4<f32>,
  normalMat: mat3x3<f32>,
  cameraPos: vec4<f32>,
  lightDir: vec4<f32>,
  lightColor: vec4<f32>,
  material: vec4<f32>, // x=metallic, y=roughness, z=exposure, w=ambient
};

@group(0) @binding(0) var<uniform> u: MaterialUniforms;
@group(0) @binding(1) var baseTex: texture_2d<f32>;
@group(0) @binding(2) var baseSampler: sampler;

struct VsIn {
  @location(0) position: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) uv: vec2<f32>,
};

struct VsOut {
  @builtin(position) clipPos: vec4<f32>,
  @location(0) worldPos: vec3<f32>,
  @location(1) worldNormal: vec3<f32>,
  @location(2) uv: vec2<f32>,
};

@vertex
fn vs_main(inp: VsIn) -> VsOut {
  var o: VsOut;
  let wp = u.model * vec4<f32>(inp.position, 1.0);
  o.clipPos = u.mvp * vec4<f32>(inp.position, 1.0);
  o.worldPos = wp.xyz;
  o.worldNormal = normalize(u.normalMat * inp.normal);
  o.uv = inp.uv;
  return o;
}

fn specularAlphaFloor(normal: vec3<f32>) -> f32 {
  let dx = dpdx(normal);
  let dy = dpdy(normal);
  return sqrt(min((dot(dx, dx) + dot(dy, dy)) / 6.0, 0.01));
}

fn filterDirectRoughness(r: f32, alphaFloor: f32) -> f32 {
  let a = r * r;
  let delta = max(2.0 * alphaFloor - a, 0.0);
  return sqrt(a + delta * delta / max(4.0 * alphaFloor, a));
}

fn distributionGGX(NdotH: f32, roughness: f32) -> f32 {
  let a = roughness * roughness;
  let a2 = a * a;
  let x = clamp(NdotH, 0.0, 1.0);
  let denom = (1.0 - x) * (1.0 + x) + a2 * x * x;
  return a2 / (PI * denom * denom);
}

fn visibilitySmithGGX(NdotV: f32, NdotL: f32, roughness: f32) -> f32 {
  let a = roughness * roughness;
  let a2 = a * a;
  let ggxV = NdotL * sqrt(NdotV * NdotV + a2 * (1.0 - NdotV) * (1.0 + NdotV));
  let ggxL = NdotV * sqrt(NdotL * NdotL + a2 * (1.0 - NdotL) * (1.0 + NdotL));
  return 0.5 / max(ggxV + ggxL, 1e-7);
}

fn fresnelSchlick(cosTheta: f32, f0: vec3<f32>) -> vec3<f32> {
  let t = clamp(1.0 - cosTheta, 0.0, 1.0);
  let t2 = t * t;
  return f0 + (vec3<f32>(1.0) - f0) * (t2 * t2 * t);
}

fn toneMapAces(x: vec3<f32>) -> vec3<f32> {
  let c = min(max(x, vec3<f32>(0.0)), vec3<f32>(65504.0));
  return clamp((c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14), vec3<f32>(0.0), vec3<f32>(1.0));
}

fn linearToSrgb(x: vec3<f32>) -> vec3<f32> {
  let c = clamp(x, vec3<f32>(0.0), vec3<f32>(1.0));
  let lo = c * 12.92;
  let hi = 1.055 * pow(c, vec3<f32>(1.0 / 2.4)) - 0.055;
  return select(lo, hi, c > vec3<f32>(0.0031308));
}

@fragment
fn fs_main(inp: VsOut) -> @location(0) vec4<f32> {
  let N = normalize(inp.worldNormal);
  let V = normalize(u.cameraPos.xyz - inp.worldPos);
  let L = normalize(u.lightDir.xyz);
  let albedo = textureSample(baseTex, baseSampler, inp.uv).rgb;
  let metallic = u.material.x;
  let alphaFloor = specularAlphaFloor(N);
  let roughness = filterDirectRoughness(max(u.material.y, 0.04), alphaFloor);
  let NdotV = max(dot(N, V), 0.001);
  let NdotL = max(dot(N, L), 0.0);
  var color = albedo * u.material.w * (1.0 - metallic);
  if (NdotL > 0.0) {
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
    color = color + (diffuse + spec) * u.lightColor.rgb * u.lightColor.w * NdotL;
  }
  let srgb = linearToSrgb(toneMapAces(color * u.material.z));
  return vec4<f32>(srgb, 1.0);
}
