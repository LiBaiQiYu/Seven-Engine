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
struct InstanceAnim {
  @location(14) anim:vec4f,
}
struct Skin {
  @location(5) joints:vec4f,
  @location(6) weights:vec4f,
}
@group(1) @binding(0) var<uniform> palette:array<mat4x4f,${MAX_GPU_SKIN_JOINTS}>;
@group(1) @binding(1) var vatTex:texture_2d<f32>;
fn skinMatrix(s:Skin)->mat4x4f{
  let j=vec4u(clamp(s.joints+0.5,vec4f(0),vec4f(${MAX_GPU_SKIN_JOINTS - 1})));
  return palette[j.x]*s.weights.x+palette[j.y]*s.weights.y+
         palette[j.z]*s.weights.z+palette[j.w]*s.weights.w;
}
fn sampleVatBone(bone:i32,row:i32)->mat4x4f{
  let bx=bone*3;
  let r0=textureLoad(vatTex,vec2i(bx,row),0);
  let r1=textureLoad(vatTex,vec2i(bx+1,row),0);
  let r2=textureLoad(vatTex,vec2i(bx+2,row),0);
  return mat4x4f(
    vec4f(r0.x,r1.x,r2.x,0.0),
    vec4f(r0.y,r1.y,r2.y,0.0),
    vec4f(r0.z,r1.z,r2.z,0.0),
    vec4f(r0.w,r1.w,r2.w,1.0),
  );
}
fn vatSkinMatrix(s:Skin,a:vec4f)->mat4x4f{
  if(a.w<=0.5){return mat4x4f(vec4f(1,0,0,0),vec4f(0,1,0,0),vec4f(0,0,1,0),vec4f(0,0,0,1));}
  let r0=i32(floor(a.x+0.5));
  let r1=i32(floor(a.y+0.5));
  let b=clamp(a.z,0.0,1.0);
  let j=vec4i(max(s.joints+0.5,vec4f(0.0)));
  let m0=sampleVatBone(j.x,r0)*s.weights.x+sampleVatBone(j.y,r0)*s.weights.y+
         sampleVatBone(j.z,r0)*s.weights.z+sampleVatBone(j.w,r0)*s.weights.w;
  if(b<=0.001 || r0==r1){return m0;}
  let m1=sampleVatBone(j.x,r1)*s.weights.x+sampleVatBone(j.y,r1)*s.weights.y+
         sampleVatBone(j.z,r1)*s.weights.z+sampleVatBone(j.w,r1)*s.weights.w;
  return m0*(1.0-b)+m1*b;
}
fn instanceModel(i:Instance)->mat4x4f{
  return mat4x4f(i.a,i.b,i.c,i.d);
}
`;
