import { WGSL_DEPTH, WGSL_ENCODING } from './wgsl-common';
export const WGSL_RIBBON = /* wgsl */ `
struct Uniforms{ vp:mat4x4f,eye:vec4f,core:vec4f,camera:vec4f,encoding:vec4f }
@group(0) @binding(0) var<uniform> u:Uniforms;
@group(0) @binding(3) var background:texture_depth_2d;
${WGSL_DEPTH}
${WGSL_ENCODING}
struct Out{ @builtin(position) clip:vec4f,@location(0) uv:vec2f,@location(1) color:vec4f }
@vertex fn vs_ribbon(@location(0) pos:vec4f,@location(1) axis:vec4f,@location(2) color:vec4f)->Out{
  let len=length(axis.xyz);
  let tangent=select(vec3f(0,1,0),axis.xyz/max(len,1e-5),len>1e-5);
  let view=u.eye.xyz-pos.xyz;
  var side=cross(view/max(length(view),1e-6),tangent);
  if(length(side)<1e-4){side=cross(vec3f(0,1,0),tangent);}
  let world=pos.xyz+side/max(length(side),1e-4)*pos.w;
  return Out(u.vp*vec4f(world,1),vec2f(axis.w,select(0.0,1.0,pos.w>=0.0)),color);
}
@fragment fn fs_ribbon(input:Out)->@location(0) vec4f{
  let across=abs(input.uv.y*2.0-1.0);
  let fade=smoothstep(0.0,0.04,input.uv.x)*(1.0-smoothstep(0.94,1.0,input.uv.x));
  let shimmer=0.88+0.12*sin(input.uv.x*32.0-u.core.y*38.0);
  let core=exp(-pow(across,1.65)*max(u.eye.w,1.0));
  let halo=pow(saturate(1.0-across),1.9);
  let hot=mix(input.color.rgb,vec3f(1,0.99,1),0.82);
  let rgb=encode((input.color.rgb*(halo*1.45)+hot*(core*u.core.x))*shimmer);
  var alpha=input.color.a*saturate(halo*1.15+core*0.85)*fade;
  if(u.camera.w>0.001){
    let z=textureLoad(background,vec2i(input.clip.xy),0);
    let gap=linearDepth(z,u.camera.xyz)-linearDepth(input.clip.z,u.camera.xyz);
    alpha*=smoothstep(0.0,u.camera.w,gap);
  }
  if(alpha<0.004){discard;}
  return select(vec4f(rgb,alpha),vec4f(rgb*alpha,alpha*0.12),u.core.z>0.5);
}
`;
