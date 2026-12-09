/**
 * Built-in WGSL shaders for the `@ure/renderer-webgpu` backend prototype (ADR-0001, ADR-0011).
 * Uses WebGPU right-handed Y-up coordinates and `zero-to-one` NDC clip depth `[0, 1]`.
 */

export const WGSL_PBR_SHADER = /* wgsl */ `
struct FrameUniforms {
  viewProjection : mat4x4<f32>,
  cameraPosFar   : vec4<f32>,
  sunDirIntensity: vec4<f32>,
  sunColor       : vec4<f32>,
  ambientSky     : vec4<f32>,
  ambientGround  : vec4<f32>,
  debugFlags     : vec4<f32>,
};

struct DrawUniforms {
  model             : mat4x4<f32>,
  baseColor         : vec4<f32>,
  pbrParams         : vec4<f32>, // x=metallic, y=roughness, z=ao, w=alphaCutoff
};

@group(0) @binding(0) var<uniform> frame : FrameUniforms;
@group(1) @binding(0) var<uniform> drawU : DrawUniforms;

struct VertexIn {
  @location(0) position : vec3<f32>,
  @location(1) normal   : vec3<f32>,
  @location(2) uv       : vec2<f32>,
};

struct VertexOut {
  @builtin(position) clipPos  : vec4<f32>,
  @location(0) worldPos       : vec3<f32>,
  @location(1) worldNormal    : vec3<f32>,
  @location(2) uv             : vec2<f32>,
};

@vertex
fn vs_main(input : VertexIn) -> VertexOut {
  var out : VertexOut;
  let wp = drawU.model * vec4<f32>(input.position, 1.0);
  out.worldPos = wp.xyz;
  out.worldNormal = normalize((drawU.model * vec4<f32>(input.normal, 0.0)).xyz);
  out.uv = input.uv;
  out.clipPos = frame.viewProjection * wp;
  return out;
}

@fragment
fn fs_main(input : VertexOut) -> @location(0) vec4<f32> {
  let N = normalize(input.worldNormal);
  let debugMode = i32(frame.debugFlags.x + 0.5);
  if (debugMode == 1) {
    return vec4<f32>(N * 0.5 + vec3<f32>(0.5), drawU.baseColor.a);
  }
  if (debugMode == 2) {
    let d = clamp(length(frame.cameraPosFar.xyz - input.worldPos) / max(frame.cameraPosFar.w, 1.0), 0.0, 1.0);
    return vec4<f32>(vec3<f32>(1.0 - d), drawU.baseColor.a);
  }

  let L = normalize(frame.sunDirIntensity.xyz);
  let V = normalize(frame.cameraPosFar.xyz - input.worldPos);
  let H = normalize(L + V);
  let ndotl = max(dot(N, L), 0.0);
  let ndoth = max(dot(N, H), 0.0);

  let metallic = clamp(drawU.pbrParams.x, 0.0, 1.0);
  let roughness = clamp(drawU.pbrParams.y, 0.04, 1.0);
  let specPow = mix(96.0, 4.0, roughness);
  let f0 = mix(vec3<f32>(0.04), drawU.baseColor.rgb, metallic);

  let diffuse = drawU.baseColor.rgb * (1.0 - metallic) * ndotl;
  let spec = f0 * pow(ndoth, specPow) * (1.0 - roughness * 0.6);
  let direct = (diffuse + spec) * frame.sunColor.rgb * frame.sunDirIntensity.w;
  let hemi = mix(frame.ambientGround.rgb, frame.ambientSky.rgb, N.y * 0.5 + 0.5);
  let color = direct + hemi * drawU.baseColor.rgb * 0.35;
  return vec4<f32>(color, drawU.baseColor.a);
}
`;

export const WGSL_SHADOW_DEPTH_SHADER = /* wgsl */ `
struct ShadowUniforms {
  lightViewProjection : mat4x4<f32>,
  model               : mat4x4<f32>,
};

@group(0) @binding(0) var<uniform> shadowU : ShadowUniforms;

@vertex
fn vs_shadow(@location(0) position : vec3<f32>) -> @builtin(position) vec4<f32> {
  return shadowU.lightViewProjection * shadowU.model * vec4<f32>(position, 1.0);
}
`;

export const WGSL_DEBUG_LINE_SHADER = /* wgsl */ `
struct LineUniforms {
  viewProjection : mat4x4<f32>,
};

@group(0) @binding(0) var<uniform> lineU : LineUniforms;

struct LineVertexIn {
  @location(0) position : vec3<f32>,
  @location(1) color    : vec4<f32>,
};

struct LineVertexOut {
  @builtin(position) clipPos : vec4<f32>,
  @location(0) color         : vec4<f32>,
};

@vertex
fn vs_line(input : LineVertexIn) -> LineVertexOut {
  var out : LineVertexOut;
  out.clipPos = lineU.viewProjection * vec4<f32>(input.position, 1.0);
  out.color = input.color;
  return out;
}

@fragment
fn fs_line(input : LineVertexOut) -> @location(0) vec4<f32> {
  return input.color;
}
`;
