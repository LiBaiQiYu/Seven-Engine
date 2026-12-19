/**
 * Built-in WGSL shaders for the `@ure/renderer-webgpu` backend prototype (ADR-0001, ADR-0011).
 * Uses WebGPU right-handed Y-up coordinates and `zero-to-one` NDC clip depth `[0, 1]`.
 */

import { WGSL_DISSOLVE } from './wgsl-dissolve';
import { WGSL_VERTEX_STREAMS } from './wgsl-vertex';
export { WGSL_PBR_SHADER } from './wgsl-pbr';

export const WGSL_SHADOW_DEPTH_SHADER = /* wgsl */ `
${WGSL_VERTEX_STREAMS}
${WGSL_DISSOLVE}
struct ShadowOut { @builtin(position) clip:vec4f, @location(0) world:vec3f, @location(1) uv:vec2f }
struct ShadowUniforms {
  lightViewProjection : mat4x4<f32>,
  model               : mat4x4<f32>,
  dissolve:vec4f,
  wind:FoliageWind,
};
struct ShadowMaskUniforms {
  uvTransform:vec4f,
  mask:vec4f,
};

@group(0) @binding(0) var<uniform> shadowU : ShadowUniforms;
@group(0) @binding(1) var shadowBaseMap : texture_2d<f32>;
@group(0) @binding(2) var shadowBaseSampler : sampler;
@group(0) @binding(3) var<uniform> shadowMaskU : ShadowMaskUniforms;

@vertex
fn vs_shadow(@location(0) position : vec3<f32>) -> ShadowOut {
  return shadowClip(foliageWorld(shadowU.model,vec4f(position,1),shadowU.wind),vec2f(0));
}
@vertex fn vs_shadow_skinned(@location(0) position:vec3f,s:Skin)->ShadowOut{
  return shadowClip(foliageWorld(shadowU.model,skinMatrix(s)*vec4f(position,1),shadowU.wind),vec2f(0));
}
@vertex fn vs_shadow_instanced(@location(0) position:vec3f,i:Instance)->ShadowOut{
  return shadowClip(foliageWorld(instanceModel(i),vec4f(position,1),shadowU.wind),vec2f(0));
}
@vertex
fn vs_shadow_mask(@location(0) position:vec3f,@location(2) uv:vec2f)->ShadowOut{
  return shadowClip(foliageWorld(shadowU.model,vec4f(position,1),shadowU.wind),uv*shadowMaskU.uvTransform.xy+shadowMaskU.uvTransform.zw);
}
@vertex fn vs_shadow_skinned_mask(@location(0) position:vec3f,@location(2) uv:vec2f,s:Skin)->ShadowOut{
  return shadowClip(foliageWorld(shadowU.model,skinMatrix(s)*vec4f(position,1),shadowU.wind),uv*shadowMaskU.uvTransform.xy+shadowMaskU.uvTransform.zw);
}
@vertex fn vs_shadow_instanced_mask(@location(0) position:vec3f,@location(2) uv:vec2f,i:Instance)->ShadowOut{
  return shadowClip(foliageWorld(instanceModel(i),vec4f(position,1),shadowU.wind),uv*shadowMaskU.uvTransform.xy+shadowMaskU.uvTransform.zw);
}
fn shadowClip(world:vec4f,uv:vec2f)->ShadowOut{
  let clip=shadowU.lightViewProjection * world;
  return ShadowOut(vec4f(clip.xy,0.5*(clip.z+clip.w),clip.w),world.xyz,uv);
}
@fragment fn fs_shadow_dissolve(input:ShadowOut){
  if(dissolveDistance(input.world,shadowU.dissolve.xy)<0.0){discard;}
}
@fragment fn fs_shadow_mask(input:ShadowOut){
  if(shadowMaskU.mask.x>0.0){
    let a=shadowMaskU.mask.y*textureSample(shadowBaseMap,shadowBaseSampler,input.uv).a;
    if(a<shadowMaskU.mask.x){discard;}
  }
  if(shadowU.dissolve.x>0.001){
    if(dissolveDistance(input.world,shadowU.dissolve.xy)<0.0){discard;}
  }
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
