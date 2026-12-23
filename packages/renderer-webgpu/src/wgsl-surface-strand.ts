import type { MaterialShaderExtension } from '@ure/renderer-core';
import { WGSL_ENCODING } from './wgsl-common';
import { WGSL_SURFACE } from './wgsl-surface';

export const WGSL_STRAND_EXT_VS_HEADER_MARKER = '/*__URE_STRAND_EXT_VS_HEADER__*/';
export const WGSL_STRAND_EXT_VS_HOOK_MARKER = '/*__URE_STRAND_EXT_VS_HOOK__*/';

/**
 * WGSL GPU-instanced view-aligned surface strand / micro-card shader (`ADR-0133`).
 * Generates tapered 3-vertex triangles directly from `@builtin(vertex_index)` (zero template VBO),
 * runs optional `MaterialShaderExtension` vertex hooks (e.g. branch sway, `ADR-0112`),
 * applies `minPixelWidth` anti-aliasing, root AO, Kajiya-Kay sheen, backlit translucency,
 * extra directional lights, CSM/single shadows, and MRT surface output.
 */
export const WGSL_SURFACE_STRAND_SHADER = /* wgsl */ `
struct StrandUniforms {
  vp: mat4x4f,
  lightVP: array<mat4x4f, 4>,
  camera: vec4f,
  sun: vec4f,
  light: vec4f,
  sky: vec4f,
  ground: vec4f,
  encoding: vec4f,
  shadow: vec4f,
  splits: vec4f,
  viewRow: vec4f,
  strandParams: vec4f, // x = pixelScale, y = minPixelWidth, z = rootOcclusion, w = tipBrightness
  backlit: vec4f,      // rgb = linear tint, w = strength
  lodMeta: vec4f,      // x = activeCount, y = totalCount, z = roughness, w = receiveShadow
  extraDirMeta: vec4f, // x = count, y = csmBlendFraction
  extraDirDirs: array<vec4f, 4>,
  extraDirColors: array<vec4f, 4>,
  ext: array<vec4f, 8>,
}

@group(0) @binding(0) var<uniform> u: StrandUniforms;
@group(0) @binding(1) var shadowAtlas: texture_depth_2d;

struct StrandIn {
  @builtin(vertex_index) vid: u32,
  @builtin(instance_index) iid: u32,
  @location(0) posLen: vec4f,
  @location(1) dirWidth: vec4f,
  @location(2) colorMeta: vec4f,
}

struct StrandOut {
  @builtin(position) clip: vec4f,
  @location(0) world: vec3f,
  @location(1) normal: vec3f,
  @location(2) tangent: vec3f,
  @location(3) color: vec3f,
  @location(4) strandInfo: vec3f, // x = t, y = tipBoost, z = coverage
}

struct StrandExtOut {
  pos: vec3f,
  normal: vec3f,
}

${WGSL_STRAND_EXT_VS_HEADER_MARKER}

fn applyStrandExtVertex(localPos: vec3f, localNormal: vec3f, worldPos: vec3f, uv: vec2f) -> StrandExtOut {
  let u_ext = u.ext;
  let extUv = uv;
  var extLocalPos = localPos;
  var extLocalNormal = localNormal;
  var extWorldPos = worldPos;
  ${WGSL_STRAND_EXT_VS_HOOK_MARKER}
  return StrandExtOut(extWorldPos, extLocalNormal);
}

@vertex fn vs_strand(in: StrandIn) -> StrandOut {
  let isTip = select(0.0, 1.0, in.vid == 2u);
  let sideSign = select(select(0.0, 1.0, in.vid == 1u), -1.0, in.vid == 0u);
  let basePos = in.posLen.xyz;
  var len = max(in.posLen.w, 1e-5);
  let rawDir = in.dirWidth.xyz;
  let dirLen = length(rawDir);
  let dir = select(vec3f(0.0, 1.0, 0.0), rawDir / max(dirLen, 1e-5), dirLen > 1e-5);
  let halfW = max(in.dirWidth.w, 1e-5);

  let activeN = max(u.lodMeta.x, 1.0);
  let totalN = max(u.lodMeta.y, 1.0);
  var lodFade = 1.0;
  if (activeN + 0.5 < totalN) {
    let idx = f32(in.iid);
    let fadeStart = activeN * 0.85;
    lodFade = 1.0 - smoothstep(fadeStart, activeN, idx);
    len *= mix(0.25, 1.0, lodFade);
  }

  let rootExt = applyStrandExtVertex(basePos, dir, basePos, vec2f(0.5, 0.0));
  let tipLocal = basePos + dir * len;
  let tipExt = applyStrandExtVertex(tipLocal, dir, tipLocal, vec2f(0.5, 1.0));

  let axisVec = tipExt.pos - rootExt.pos;
  let axisLen = length(axisVec);
  let axis = select(normalize(rootExt.normal), axisVec / max(axisLen, 1e-5), axisLen > 1e-5);
  let centerWorld = mix(rootExt.pos, tipExt.pos, isTip);
  let toCamRaw = u.camera.xyz - centerWorld;
  let toCam = toCamRaw / max(length(toCamRaw), 1e-4);

  var sideVec = cross(toCam, axis);
  var sideLen = length(sideVec);
  if (sideLen < 1e-4) {
    let fallback = select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), abs(axis.y) < 0.9);
    sideVec = cross(fallback, axis);
    sideLen = max(length(sideVec), 1e-4);
  }
  sideVec /= sideLen;

  let clipCenter = u.vp * vec4f(centerWorld, 1.0);
  let worldPerPixel = max(clipCenter.w, 0.001) * max(u.strandParams.x, 1e-6);
  let minHalfW = worldPerPixel * max(u.strandParams.y, 0.0) * 0.5;
  let finalHalfW = max(halfW, minHalfW);
  let widthCoverage = clamp(halfW / max(finalHalfW, 1e-6), 0.25, 1.0);

  let worldPos = centerWorld + sideVec * (sideSign * finalHalfW * (1.0 - isTip));
  let outNormal = normalize(mix(rootExt.normal, toCam, 0.35));

  return StrandOut(
    u.vp * vec4f(worldPos, 1.0),
    worldPos,
    outNormal,
    axis,
    in.colorMeta.rgb,
    vec3f(isTip, in.colorMeta.w, clamp(widthCoverage * lodFade, 0.0, 1.0)),
  );
}

${WGSL_ENCODING}
${WGSL_SURFACE}

fn strandSampleTile(i: i32, pos: vec3f, n: vec3f, nl: f32) -> f32 {
  let multi = u.shadow.x > 1.0;
  let normalBias = u.shadow.z * (1.0 + f32(i) * 1.35);
  let clip = u.lightVP[i] * vec4f(pos + n * normalBias, 1.0);
  let proj = clip.xyz / max(clip.w, 0.0001) * 0.5 + 0.5;
  let edge = select(0.001, 0.004, multi);
  if (any(proj.xy <= vec2f(edge)) || any(proj.xy >= vec2f(1.0 - edge)) || proj.z <= 0.0 || proj.z >= 1.0) {
    return 1.0;
  }
  let size = i32(textureDimensions(shadowAtlas).x);
  let tile = select(size, size / 2, multi);
  let origin = vec2i(i % 2, i / 2) * tile;
  let bias = u.shadow.y * (1.0 + f32(i) * 0.65) * max(1.0 - nl, select(0.35, 0.45, multi));
  let depth = proj.z - bias;
  let uv = proj.xy * f32(tile);
  let center = vec2i(floor(uv));
  let radius = select(0, 1, u.shadow.w > 0.5);
  var sum = 0.0;
  for (var y = -radius; y <= radius; y++) {
    for (var x = -radius; x <= radius; x++) {
      let p = clamp(center + vec2i(x, y), vec2i(0), vec2i(tile - 1));
      let yTexel = tile - 1 - p.y;
      let closest = textureLoad(shadowAtlas, origin + vec2i(p.x, yTexel), 0);
      sum += select(0.0, 1.0, depth <= closest);
    }
  }
  return sum / select(1.0, 9.0, radius == 1);
}

fn strandVisibility(pos: vec3f, n: vec3f, nl: f32) -> f32 {
  let count = i32(u.shadow.x);
  if (count <= 0) { return 1.0; }
  if (count == 1) { return strandSampleTile(0, pos, n, nl); }
  let z = -dot(u.viewRow, vec4f(pos, 1.0));
  var i = 0;
  while (i + 1 < count && z > u.splits[i]) { i++; }
  let current = strandSampleTile(i, pos, n, nl);
  let blend = u.extraDirMeta.y;
  if (i + 1 < count && blend > 0.001) {
    let start = select(0.0, u.splits[max(i - 1, 0)], i > 0);
    let band = max((u.splits[i] - start) * blend, 0.35);
    let t = saturate(1.0 + (z - u.splits[i]) / band);
    if (t > 0.001) { return mix(current, strandSampleTile(i + 1, pos, n, nl), t); }
  }
  return current;
}

fn evalStrandLight(
  albedo: vec3f,
  n: vec3f,
  tAxis: vec3f,
  v: vec3f,
  l: vec3f,
  radiance: vec3f,
  t: f32,
  rough: f32,
  shadow: f32,
) -> vec3f {
  let wrap = clamp((dot(n, l) + 0.52) / 1.52, 0.0, 1.0);
  let h = normalize(l + v);
  let tDotH = dot(tAxis, h);
  let sinTH = sqrt(max(0.0, 1.0 - tDotH * tDotH));
  let specExp = mix(10.0, 44.0, clamp(1.0 - rough, 0.0, 1.0));
  let sheen = pow(sinTH, specExp) * (0.16 * (0.3 + 0.7 * t));
  let backDot = clamp(dot(v, -normalize(l + tAxis * 0.25)), 0.0, 1.0);
  let backlit = pow(backDot, 3.0) * u.backlit.w * (0.25 + 0.75 * t);
  let transTerm = u.backlit.rgb * (albedo * 0.85 + vec3f(0.04)) * backlit;
  return (albedo * wrap + vec3f(sheen) + transTerm) * radiance * shadow;
}

fn shadeStrand(in: StrandOut) -> SurfaceOut {
  let t = clamp(in.strandInfo.x, 0.0, 1.0);
  let n = normalize(in.normal);
  let tAxis = normalize(in.tangent);
  let v = normalize(u.camera.xyz - in.world);
  let sunL = normalize(u.sun.xyz);

  let rootAo = mix(clamp(u.strandParams.z, 0.0, 1.0), 1.0, smoothstep(0.0, 0.65, t));
  let tipGain = mix(1.0, max(in.strandInfo.y * u.strandParams.w, 0.5), smoothstep(0.1, 1.0, t));
  let albedo = max(in.color * tipGain, vec3f(0.0));
  let rough = clamp(u.lodMeta.z, 0.1, 1.0);

  var shadow = 1.0;
  if (u.lodMeta.w > 0.5 && u.shadow.x > 0.5) {
    shadow = strandVisibility(in.world, n, max(dot(n, sunL), 0.25));
  }

  let hemi = n.y * 0.5 + 0.5;
  var color = mix(u.ground.rgb, u.sky.rgb, hemi) * (u.sky.a * rootAo) * albedo;
  color += evalStrandLight(albedo, n, tAxis, v, sunL, u.light.rgb * u.light.a, t, rough, shadow);
  let extraCount = i32(u.extraDirMeta.x);
  for (var i = 0; i < 4; i++) {
    if (i >= extraCount) { break; }
    color += evalStrandLight(albedo, n, tAxis, v, normalize(u.extraDirDirs[i].xyz), u.extraDirColors[i].rgb, t, rough, 1.0);
  }
  color *= mix(0.65, 1.0, in.strandInfo.z);
  return SurfaceOut(vec4f(min(encode(color), vec3f(65504.0)), 1.0), packSurface(n, rough, 0.02));
}

@fragment fn fs_strand(in: StrandOut) -> @location(0) vec4f {
  return shadeStrand(in).color;
}

@fragment fn fs_strand_mrt(in: StrandOut) -> SurfaceOut {
  return shadeStrand(in);
}
`;

/** Patch `WGSL_SURFACE_STRAND_SHADER` with an optional `MaterialShaderExtension` WGSL vertex hook. */
export function patchWgslStrandShader(
  baseSource: string,
  ext: MaterialShaderExtension | null | undefined,
): string {
  const w = ext?.wgsl;
  const header = w?.vertexHeader ?? '';
  const transform = w?.vertexTransform ?? '';
  return baseSource
    .replace(WGSL_STRAND_EXT_VS_HEADER_MARKER, header)
    .replace(WGSL_STRAND_EXT_VS_HOOK_MARKER, transform);
}
