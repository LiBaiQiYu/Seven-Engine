/**
 * Minimal WGSL core shaders for `WebGPUCoreBackend` (ADR-0091).
 * Matches G001-G009 verified PBR, PCF shadow, tone mapping, and IEC 61966-2-1 sRGB math
 * with zero terrain, water, sky, singularity, or optional post-FX dependencies.
 */

export const WGSL_CORE_PBR_SHADER = /* wgsl */ `
const PI : f32 = 3.14159265359;

struct CoreUniforms {
  model : mat4x4<f32>,
  viewProj : mat4x4<f32>,
  lightViewProj : mat4x4<f32>,
  normalCol0 : vec4<f32>,
  normalCol1 : vec4<f32>,
  normalCol2 : vec4<f32>,
  baseColor : vec4<f32>,
  emissiveAlpha : vec4<f32>,
  pbrParams : vec4<f32>,      // x=metallic, y=roughness, z=normalScale, w=occlusionStrength
  cameraShadow : vec4<f32>,   // xyz=cameraPos, w=shadowNormalBias
  sunDirInt : vec4<f32>,      // xyz=sunDir, w=sunIntensity
  sunColorBias : vec4<f32>,   // xyz=sunColor, w=shadowBias
  ambientSky : vec4<f32>,     // xyz=skyColor, w=ambientIntensity
  ambientGround : vec4<f32>,  // xyz=groundColor, w=iblIntensity
  texFlags : vec4<f32>,       // x=base, y=normal, z=mr, w=ao
  modeFlags : vec4<f32>,      // x=isUnlit, y=hasEmissive, z=shadowEnabled, w=shadowPcf
  outputParams : vec4<f32>,   // x=applyOutputEncoding, y=toneMappingMode, z=exposure, w=gamma
  envParams : vec4<f32>,      // x=hasEnvMap, y=envMaxMip, z=envRotation, w=multiScatter
  irradianceSh : array<vec4<f32>, 9>, // rgb=SH coeff, [0].w=hasIrradianceSh
  uvTransform : vec4<f32>,            // xy=scale, zw=offset
};

@group(0) @binding(0) var<uniform> u : CoreUniforms;
@group(0) @binding(1) var linearSampler : sampler;
@group(0) @binding(2) var baseColorMap : texture_2d<f32>;
@group(0) @binding(3) var normalMap : texture_2d<f32>;
@group(0) @binding(4) var mrMap : texture_2d<f32>;
@group(0) @binding(5) var aoMap : texture_2d<f32>;
@group(0) @binding(6) var emissiveMap : texture_2d<f32>;
@group(0) @binding(7) var shadowMap : texture_depth_2d;
@group(0) @binding(8) var envMap : texture_cube<f32>;
@group(0) @binding(9) var envSampler : sampler;
@group(0) @binding(10) var brdfLut : texture_2d<f32>;

struct VertexIn {
  @location(0) position : vec3<f32>,
  @location(1) normal : vec3<f32>,
  @location(2) uv : vec2<f32>,
};

struct VertexOut {
  @builtin(position) clipPos : vec4<f32>,
  @location(0) worldPos : vec3<f32>,
  @location(1) worldNormal : vec3<f32>,
  @location(2) uv : vec2<f32>,
  @location(3) shadowCoord : vec4<f32>,
};

@vertex
fn vs_main(input : VertexIn) -> VertexOut {
  let wp = u.model * vec4<f32>(input.position, 1.0);
  let nMat = mat3x3<f32>(u.normalCol0.xyz, u.normalCol1.xyz, u.normalCol2.xyz);
  let wn = normalize(nMat * input.normal);
  var out : VertexOut;
  out.clipPos = u.viewProj * wp;
  out.worldPos = wp.xyz;
  out.worldNormal = wn;
  out.uv = input.uv * u.uvTransform.xy + u.uvTransform.zw;
  out.shadowCoord = u.lightViewProj * vec4<f32>(wp.xyz + wn * u.cameraShadow.w, 1.0);
  return out;
}

fn linearToSrgb(c : vec3<f32>) -> vec3<f32> {
  let x = clamp(c, vec3<f32>(0.0), vec3<f32>(1.0));
  let lo = x * 12.92;
  let hi = 1.055 * pow(max(x, vec3<f32>(0.0031308)), vec3<f32>(1.0 / 2.4)) - 0.055;
  return select(lo, hi, x > vec3<f32>(0.0031308));
}

fn srgbToLinear(s : vec3<f32>) -> vec3<f32> {
  let x = clamp(s, vec3<f32>(0.0), vec3<f32>(1.0));
  let lo = x / 12.92;
  let hi = pow(max((x + 0.055) / 1.055, vec3<f32>(0.0)), vec3<f32>(2.4));
  return select(lo, hi, x > vec3<f32>(0.04045));
}

fn toneMapReinhard(x : vec3<f32>) -> vec3<f32> {
  let c = max(x, vec3<f32>(0.0));
  return c / (c + vec3<f32>(1.0));
}

fn toneMapAces(x : vec3<f32>) -> vec3<f32> {
  let v = min(max(x, vec3<f32>(0.0)), vec3<f32>(65504.0));
  return clamp((v * (2.51 * v + 0.03)) / (v * (2.43 * v + 0.59) + 0.14), vec3<f32>(0.0), vec3<f32>(1.0));
}

fn encodeOutput(linearColor : vec3<f32>) -> vec3<f32> {
  let e = max(linearColor * u.outputParams.z, vec3<f32>(0.0));
  var m = e;
  if (u.outputParams.y > 1.5) {
    m = toneMapAces(e);
  } else if (u.outputParams.y > 0.5) {
    m = toneMapReinhard(e);
  }
  if (abs(u.outputParams.w - 2.2) < 0.01) {
    return linearToSrgb(m);
  }
  return pow(clamp(m, vec3<f32>(0.0), vec3<f32>(1.0)), vec3<f32>(1.0 / max(u.outputParams.w, 0.1)));
}

fn perturbNormal(N : vec3<f32>, wp : vec3<f32>, uv : vec2<f32>, mapN : vec3<f32>, scale : f32) -> vec3<f32> {
  let dp1 = dpdx(wp);
  let dp2 = dpdy(wp);
  let duv1 = dpdx(uv);
  let duv2 = dpdy(uv);
  let sp = max(max(abs(dp1.x), max(abs(dp1.y), abs(dp1.z))), max(abs(dp2.x), max(abs(dp2.y), abs(dp2.z))));
  let su = max(max(abs(duv1.x), abs(duv1.y)), max(abs(duv2.x), abs(duv2.y)));
  if (sp <= 1e-18 || su <= 1e-18) { return N; }
  let ndp1 = dp1 / sp;
  let ndp2 = dp2 / sp;
  let nduv1 = duv1 / su;
  let nduv2 = duv2 / su;
  let dp2p = cross(ndp2, N);
  let dp1p = cross(N, ndp1);
  let T = dp2p * nduv1.x + dp1p * nduv2.x;
  let B = dp2p * nduv1.y + dp1p * nduv2.y;
  let maxLen = max(dot(T, T), dot(B, B));
  if (maxLen < 1e-6) { return N; }
  let invmax = inverseSqrt(maxLen);
  var n = mapN * 2.0 - 1.0;
  n.x *= scale;
  n.y *= scale;
  return normalize(mat3x3<f32>(T * invmax, B * invmax, N) * n);
}

fn specularAlphaFloor(n : vec3<f32>) -> f32 {
  let dx = dpdx(n);
  let dy = dpdy(n);
  return sqrt(min((dot(dx, dx) + dot(dy, dy)) / 6.0, 0.01));
}

fn filterDirectRoughness(r : f32, floorA : f32) -> f32 {
  let a = r * r;
  let d = max(2.0 * floorA - a, 0.0);
  return sqrt(a + d * d / max(4.0 * floorA, a));
}

fn distributionGGX(NdotH : f32, r : f32) -> f32 {
  let a = r * r;
  let a2 = a * a;
  let x = clamp(NdotH, 0.0, 1.0);
  let denom = (1.0 - x) * (1.0 + x) + a2 * x * x;
  return a2 / (PI * denom * denom);
}

fn visibilitySmithGGX(NdotV : f32, NdotL : f32, r : f32) -> f32 {
  let a = r * r;
  let a2 = a * a;
  let gv = NdotL * sqrt(NdotV * NdotV + a2 * (1.0 - NdotV) * (1.0 + NdotV));
  let gl = NdotV * sqrt(NdotL * NdotL + a2 * (1.0 - NdotL) * (1.0 + NdotL));
  return 0.5 / max(gv + gl, 1e-7);
}

fn fresnelSchlick(c : f32, F0 : vec3<f32>) -> vec3<f32> {
  let t = clamp(1.0 - c, 0.0, 1.0);
  let t2 = t * t;
  return F0 + (vec3<f32>(1.0) - F0) * (t2 * t2 * t);
}

fn fresnelSchlickRoughness(c : f32, F0 : vec3<f32>, r : f32) -> vec3<f32> {
  let t = clamp(1.0 - c, 0.0, 1.0);
  let t2 = t * t;
  return F0 + (max(vec3<f32>(1.0 - r), F0) - F0) * (t2 * t2 * t);
}

fn rotateEnvY(v : vec3<f32>, a : f32) -> vec3<f32> {
  let c = cos(a);
  let s = sin(a);
  return vec3<f32>(c * v.x + s * v.z, v.y, -s * v.x + c * v.z);
}

fn specularDominantDir(n : vec3<f32>, r : vec3<f32>, rough : f32) -> vec3<f32> {
  let s = clamp(1.0 - rough, 0.0, 1.0);
  return normalize(mix(n, r, s * (sqrt(s) + rough)));
}

fn evalIrradianceSh(n : vec3<f32>) -> vec3<f32> {
  let c = u.irradianceSh[0].xyz * 0.28209479
    + u.irradianceSh[1].xyz * (0.48860251 * n.y)
    + u.irradianceSh[2].xyz * (0.48860251 * n.z)
    + u.irradianceSh[3].xyz * (0.48860251 * n.x)
    + u.irradianceSh[4].xyz * (1.09254843 * n.x * n.y)
    + u.irradianceSh[5].xyz * (1.09254843 * n.y * n.z)
    + u.irradianceSh[6].xyz * (0.31539157 * (3.0 * n.z * n.z - 1.0))
    + u.irradianceSh[7].xyz * (1.09254843 * n.x * n.z)
    + u.irradianceSh[8].xyz * (0.54627422 * (n.x * n.x - n.y * n.y));
  return max(c, vec3<f32>(0.0));
}

fn sampleShadow(sc : vec4<f32>, bias : f32, ndotl : f32, pcf : bool) -> f32 {
  let ndc = sc.xyz / max(sc.w, 0.0001);
  let uv = vec2<f32>(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
  let z = ndc.z;
  if (uv.x <= 0.001 || uv.x >= 0.999 || uv.y <= 0.001 || uv.y >= 0.999 || z <= 0.0 || z >= 1.0) {
    return 1.0;
  }
  let sb = max(bias * (1.0 - ndotl), bias * 0.35);
  let cur = z - sb;
  let dims = vec2<i32>(textureDimensions(shadowMap));
  let maxC = dims - vec2<i32>(1, 1);
  let base = vec2<i32>(floor(uv * vec2<f32>(dims)));
  if (!pcf) {
    let d = textureLoad(shadowMap, clamp(base, vec2<i32>(0), maxC), 0);
    return select(1.0, 0.0, cur > d);
  }
  var lit = 0.0;
  for (var x = -1; x <= 1; x++) {
    for (var y = -1; y <= 1; y++) {
      let d = textureLoad(shadowMap, clamp(base + vec2<i32>(x, y), vec2<i32>(0), maxC), 0);
      lit += select(1.0, 0.0, cur > d);
    }
  }
  return lit / 9.0;
}

@fragment
fn fs_main(input : VertexOut, @builtin(front_facing) frontFacing : bool) -> @location(0) vec4<f32> {
  var geomN = normalize(input.worldNormal);
  if (!frontFacing) { geomN = -geomN; }
  let alphaFloor = specularAlphaFloor(geomN);
  let baseSample = textureSample(baseColorMap, linearSampler, input.uv);
  let normSample = textureSample(normalMap, linearSampler, input.uv);
  let mrSample = textureSample(mrMap, linearSampler, input.uv);
  let aoSample = textureSample(aoMap, linearSampler, input.uv);
  let emSample = textureSample(emissiveMap, linearSampler, input.uv);

  var albedo = u.baseColor;
  if (u.texFlags.x > 0.5) {
    albedo = vec4<f32>(albedo.rgb * srgbToLinear(baseSample.rgb), albedo.a * baseSample.a);
  }
  if (u.emissiveAlpha.w > 0.0 && albedo.a < u.emissiveAlpha.w) { discard; }

  if (u.modeFlags.x > 0.5) {
    let col = select(albedo.rgb, encodeOutput(albedo.rgb), u.outputParams.x > 0.5);
    return vec4<f32>(col, albedo.a);
  }

  var N = geomN;
  if (u.texFlags.y > 0.5) {
    N = perturbNormal(N, input.worldPos, input.uv, normSample.xyz, u.pbrParams.z);
  }
  var metallic = u.pbrParams.x;
  var roughness = u.pbrParams.y;
  if (u.texFlags.z > 0.5) {
    roughness *= mrSample.g;
    metallic *= mrSample.b;
  }
  metallic = clamp(metallic, 0.0, 1.0);
  roughness = clamp(roughness, 0.04, 1.0);
  var ao = 1.0;
  if (u.texFlags.w > 0.5) { ao = mix(1.0, aoSample.r, u.pbrParams.w); }

  let V = normalize(u.cameraShadow.xyz - input.worldPos);
  let L = normalize(u.sunDirInt.xyz);
  let F0 = mix(vec3<f32>(0.04), albedo.rgb, metallic);
  let geomNdotL = max(dot(geomN, L), 0.0);
  var shadow = 1.0;
  if (u.modeFlags.z > 0.5) {
    shadow = sampleShadow(input.shadowCoord, u.sunColorBias.w, geomNdotL, u.modeFlags.w > 0.5);
  }
  let NdotL = max(dot(N, L), 0.0);
  var Lo = vec3<f32>(0.0);
  if (NdotL > 0.0) {
    let NdotV = max(dot(N, V), 0.001);
    let H = normalize(V + L);
    let NdotH = max(dot(N, H), 0.0);
    let HdotV = max(dot(H, V), 0.0);
    let dr = filterDirectRoughness(roughness, alphaFloor);
    let D = distributionGGX(NdotH, dr);
    let vis = visibilitySmithGGX(NdotV, NdotL, dr);
    let F = fresnelSchlick(HdotV, F0);
    let fDiel = fresnelSchlick(HdotV, vec3<f32>(0.04)).x;
    let diffuse = ((1.0 - fDiel) * (1.0 - metallic) * albedo.rgb) / PI;
    Lo = (diffuse + (D * vis) * F) * (u.sunColorBias.xyz * (u.sunDirInt.w * shadow)) * NdotL;
  }
  let NdotV = max(dot(N, V), 0.001);
  var diffIbl = vec3<f32>(0.0);
  var specIbl = vec3<f32>(0.0);
  if (u.envParams.x > 0.5) {
    let Nrot = rotateEnvY(N, u.envParams.z);
    let Rrot = rotateEnvY(specularDominantDir(N, reflect(-V, N), roughness), u.envParams.z);
    let brdfUv = vec2<f32>(clamp(NdotV, 0.001, 0.999), clamp(roughness, 0.001, 0.999));
    let brdf = textureSampleLevel(brdfLut, linearSampler, brdfUv, 0.0).rg;
    let Fss = F0 * brdf.x + brdf.y;
    let Ess = brdf.x + brdf.y;
    let Ems = max(1.0 - Ess, 0.0);
    let Favg = F0 + (vec3<f32>(1.0) - F0) / 21.0;
    let Fms = (Fss * Favg) / max(vec3<f32>(1.0) - Favg * Ems, vec3<f32>(1e-4));
    let FmsEms = select(vec3<f32>(0.0), Fms * Ems, u.envParams.w > 0.5);
    let prefiltered = textureSampleLevel(envMap, envSampler, Rrot, roughness * u.envParams.y).rgb;
    let hasSh = u.irradianceSh[0].w > 0.5;
    let envIrr = select(mix(u.ambientGround.xyz, u.ambientSky.xyz, N.y * 0.5 + 0.5), evalIrradianceSh(Nrot), hasSh);
    let multiIrr = select(prefiltered, envIrr, hasSh);
    specIbl = (prefiltered * Fss + multiIrr * FmsEms) * u.ambientGround.w;
    let kS = clamp(Fss + FmsEms, vec3<f32>(0.0), vec3<f32>(1.0));
    diffIbl = (vec3<f32>(1.0) - kS) * (1.0 - metallic) * albedo.rgb * (envIrr * u.ambientSky.w);
  } else {
    let Fa = fresnelSchlickRoughness(NdotV, F0, roughness);
    let fDielA = fresnelSchlickRoughness(NdotV, vec3<f32>(0.04), roughness).x;
    let irr = mix(u.ambientGround.xyz, u.ambientSky.xyz, N.y * 0.5 + 0.5) * u.ambientSky.w;
    diffIbl = (1.0 - fDielA) * (1.0 - metallic) * albedo.rgb * irr;
    if (u.ambientGround.w > 0.0001) {
      let R = reflect(-V, N);
      let rh = smoothstep(-0.35 - roughness * 0.45, 0.45 + roughness * 0.45, R.y);
      let hg = mix(u.ambientGround.xyz, u.ambientSky.xyz, 0.65) * 1.15;
      var er = mix(u.ambientGround.xyz * 0.75, u.ambientSky.xyz * 1.2, rh);
      let hb = exp(-abs(R.y) * (5.5 - roughness * 3.5));
      er = mix(er, hg, hb * (1.0 - roughness * 0.65) * 0.45);
      let sg = pow(max(dot(R, L), 0.0), mix(96.0, 4.0, roughness * roughness)) * (1.0 - roughness * 0.85) * 0.65;
      er += u.sunColorBias.xyz * sg;
      specIbl = Fa * er * (u.ambientGround.w * mix(1.0, 0.32, roughness * roughness));
    }
  }
  var emissive = u.emissiveAlpha.xyz;
  if (u.modeFlags.y > 0.5) { emissive *= srgbToLinear(emSample.rgb); }
  let linear = Lo + (diffIbl + specIbl) * ao + emissive;
  let color = select(linear, encodeOutput(linear), u.outputParams.x > 0.5);
  return vec4<f32>(color, albedo.a);
}
`;

export const WGSL_CORE_SHADOW_SHADER = /* wgsl */ `
struct ShadowUniforms {
  lightViewProj : mat4x4<f32>,
  model : mat4x4<f32>,
};
@group(0) @binding(0) var<uniform> su : ShadowUniforms;
@vertex
fn vs_shadow(@location(0) position : vec3<f32>) -> @builtin(position) vec4<f32> {
  return su.lightViewProj * su.model * vec4<f32>(position, 1.0);
}
`;

export const WGSL_CORE_POST_SHADER = /* wgsl */ `
struct PostUniforms {
  params : vec4<f32>, // x=toneMappingMode, y=exposure, z=gamma, w=unused
};
@group(0) @binding(0) var<uniform> pu : PostUniforms;
@group(0) @binding(1) var postSampler : sampler;
@group(0) @binding(2) var sceneTex : texture_2d<f32>;

struct PostOut {
  @builtin(position) pos : vec4<f32>,
  @location(0) uv : vec2<f32>,
};

@vertex
fn vs_post(@builtin(vertex_index) idx : u32) -> PostOut {
  let x = f32((idx & 1u) << 2u) - 1.0;
  let y = f32((idx & 2u) << 1u) - 1.0;
  var out : PostOut;
  out.pos = vec4<f32>(x, y, 0.0, 1.0);
  out.uv = vec2<f32>(x * 0.5 + 0.5, 0.5 - y * 0.5);
  return out;
}

fn linearToSrgb(c : vec3<f32>) -> vec3<f32> {
  let x = clamp(c, vec3<f32>(0.0), vec3<f32>(1.0));
  let lo = x * 12.92;
  let hi = 1.055 * pow(max(x, vec3<f32>(0.0031308)), vec3<f32>(1.0 / 2.4)) - 0.055;
  return select(lo, hi, x > vec3<f32>(0.0031308));
}
fn toneMapReinhard(x : vec3<f32>) -> vec3<f32> { let c = max(x, vec3<f32>(0.0)); return c / (c + vec3<f32>(1.0)); }
fn toneMapAces(x : vec3<f32>) -> vec3<f32> {
  let v = min(max(x, vec3<f32>(0.0)), vec3<f32>(65504.0));
  return clamp((v * (2.51 * v + 0.03)) / (v * (2.43 * v + 0.59) + 0.14), vec3<f32>(0.0), vec3<f32>(1.0));
}

@fragment
fn fs_post(input : PostOut) -> @location(0) vec4<f32> {
  let src = textureSample(sceneTex, postSampler, input.uv);
  let e = max(src.rgb * pu.params.y, vec3<f32>(0.0));
  var m = e;
  if (pu.params.x > 1.5) { m = toneMapAces(e); }
  else if (pu.params.x > 0.5) { m = toneMapReinhard(e); }
  let rgb = select(
    pow(clamp(m, vec3<f32>(0.0), vec3<f32>(1.0)), vec3<f32>(1.0 / max(pu.params.z, 0.1))),
    linearToSrgb(m),
    abs(pu.params.z - 2.2) < 0.01,
  );
  return vec4<f32>(rgb, 1.0);
}
`;
