import { WGSL_PARTICLE_FX } from './wgsl-particle-fx';
import { WGSL_DEPTH, WGSL_ENCODING } from './wgsl-common';
export const WGSL_BILLBOARD = /* wgsl */ `
struct Uniforms{ vp:mat4x4f,right:vec4f,up:vec4f,camera:vec4f,encoding:vec4f,
  fx:vec4f,forward:vec4f,sun:vec4f,light:vec4f,sky:vec4f,ground:vec4f }
@group(0) @binding(0) var<uniform> u:Uniforms;
@group(0) @binding(1) var sprite:texture_2d<f32>;
@group(0) @binding(2) var spriteSampler:sampler;
@group(0) @binding(3) var background:texture_depth_2d;
${WGSL_DEPTH}
${WGSL_ENCODING}
struct Out{ @builtin(position) clip:vec4f,@location(0) uv:vec2f,@location(1) color:vec4f,@location(2) local:vec4f }
struct Instance{ @location(0) pos:vec4f,@location(1) color:vec4f,@location(2) params:vec4f }
fn billboard(i:u32,instance:Instance,velocity:vec3f,mode:u32)->Out{
  let pos=instance.pos;
  let params=instance.params;
  let corner=array<vec2f,6>(vec2f(0,0),vec2f(1,0),vec2f(1,1),vec2f(0,0),vec2f(1,1),vec2f(0,1))[i];
  var world:vec3f;
  if(mode==2u){
    let nLen=length(velocity);
    let N=select(vec3f(0,1,0),velocity/max(nLen,1e-4),nLen>1e-4);
    let refAxis=select(vec3f(1,0,0),vec3f(0,1,0),abs(N.y)<0.99);
    let T=normalize(cross(refAxis,N));
    let B=cross(N,T);
    let p=(corner-0.5)*params.zw*pos.w;
    let c=cos(params.x);
    let s=sin(params.x);
    let r=vec2f(p.x*c-p.y*s,p.x*s+p.y*c);
    world=pos.xyz+T*r.x+B*r.y;
  }else if(mode==1u){
    let screen=vec2f(dot(velocity,u.right.xyz),dot(velocity,u.up.xyz));
    let speed=length(screen);
    let axis=select(vec2f(0,1),screen/max(speed,0.05),speed>0.05);
    let stretch=clamp(1.0+length(velocity)*(0.28+u.fx.w*2.2),1.0,6.0);
    let p=(corner-0.5)*vec2f(params.z,max(params.w,stretch))*pos.w;
    let plane=vec2f(axis.y,-axis.x)*p.x+axis*p.y;
    world=pos.xyz+u.right.xyz*plane.x+u.up.xyz*plane.y;
  }else{
    let p=(corner-0.5)*params.zw*pos.w;
    let c=cos(params.x);
    let s=sin(params.x);
    let plane=vec2f(p.x*c-p.y*s,p.x*s+p.y*c);
    world=pos.xyz+u.right.xyz*plane.x+u.up.xyz*plane.y;
  }
  var uv=corner;
  var life=saturate(params.y);
  if(u.right.w*u.up.w>1.5){
    let frame=floor(params.y+0.5);
    let row=floor(frame/u.right.w);
    uv=(vec2f(frame-row*u.right.w,row)+corner)/vec2f(u.right.w,u.up.w);
    life=0.0;
  }
  return Out(u.vp*vec4f(world,1),uv,instance.color,vec4f(corner,life,params.x));
}
@vertex fn vs_billboard(@builtin(vertex_index) i:u32,instance:Instance)->Out{
  return billboard(i,instance,vec3f(0),0u);
}
@vertex fn vs_stretched(@builtin(vertex_index) i:u32,instance:Instance,@location(3) velocity:vec3f)->Out{
  return billboard(i,instance,velocity,1u);
}
@vertex fn vs_aligned(@builtin(vertex_index) i:u32,instance:Instance,@location(3) normal:vec3f)->Out{
  return billboard(i,instance,normal,2u);
}
@fragment fn fs_billboard_standard_hdr(input:Out)->@location(0) vec4f{
  let tex=textureSample(sprite,spriteSampler,input.uv);
  return vec4f(input.color.rgb*tex.rgb,input.color.a*tex.a);
}
@fragment fn fs_billboard_standard(input:Out)->@location(0) vec4f{
  let tex=textureSample(sprite,spriteSampler,input.uv);
  return vec4f(encode(input.color.rgb*tex.rgb),input.color.a*tex.a);
}
${WGSL_PARTICLE_FX}
`;
