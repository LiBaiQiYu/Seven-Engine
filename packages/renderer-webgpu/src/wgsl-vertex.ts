import { MAX_GPU_SKIN_JOINTS } from '@ure/renderer-core';
import { WGSL_FOLIAGE } from './foliage-wind';

export const WGSL_VERTEX_STREAMS = /* wgsl */ `
${WGSL_FOLIAGE}
struct Instance {
  @location(7) a:vec4f,
  @location(8) b:vec4f,
  @location(9) c:vec4f,
  @location(10) d:vec4f,
  @location(11) tint:vec4f,
}
struct InstanceEmissive {
  @location(13) emissive:vec4f,
}
struct Skin {
  @location(5) joints:vec4f,
  @location(6) weights:vec4f,
}
@group(1) @binding(0) var<uniform> palette:array<mat4x4f,${MAX_GPU_SKIN_JOINTS}>;
fn skinMatrix(s:Skin)->mat4x4f{
  let j=vec4u(clamp(s.joints+0.5,vec4f(0),vec4f(${MAX_GPU_SKIN_JOINTS - 1})));
  return palette[j.x]*s.weights.x+palette[j.y]*s.weights.y+
         palette[j.z]*s.weights.z+palette[j.w]*s.weights.w;
}
fn instanceModel(i:Instance)->mat4x4f{
  return mat4x4f(i.a,i.b,i.c,i.d);
}
`;
