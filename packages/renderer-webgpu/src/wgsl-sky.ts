import { WGSL_LATTICE_NOISE } from './wgsl-lattice-noise';
import { WGSL_SKY_NOISE } from './wgsl-sky-noise';
import { WGSL_SINGULARITY } from './wgsl-singularity';
import { WGSL_SEASCAPE } from './wgsl-seascape';
import { WGSL_SKYSCAPE } from './wgsl-skyscape';
import { WGSL_CLOUDS } from './wgsl-clouds';
import { WGSL_ENCODING, WGSL_NOISE } from './wgsl-common';

export const WGSL_SKY = /* wgsl */ `
struct Sky{
  inverseVP:mat4x4f,
  sun:vec4f, light:vec4f, zenith:vec4f, horizon:vec4f, ground:vec4f,
  cloud:vec4f, encoding:vec4f, sea:vec4f, travel:vec4f, lens:vec4f, flow:vec4f, disk:array<vec4f,200>,
}
@group(0) @binding(0) var<uniform> u:Sky;
${WGSL_ENCODING}
${WGSL_NOISE}
${WGSL_LATTICE_NOISE}
struct Out{ @builtin(position) position:vec4f, @location(0) ndc:vec2f }
@vertex fn vs_sky(@builtin(vertex_index) i:u32)->Out{
  let p=vec2f(f32((i<<1u)&2u),f32(i&2u))*2.0-1.0;
  return Out(vec4f(p,1,1),p);
}
${WGSL_CLOUDS}
${WGSL_SKY_NOISE}
${WGSL_SEASCAPE}
${WGSL_SKYSCAPE}
${WGSL_SINGULARITY}
fn world(p:vec4f)->vec3f{
  return p.xyz/max(abs(p.w),1e-5)*select(1.0,-1.0,p.w<0.0);
}
@fragment fn fs_sky(input:Out)->@location(0) vec4f{
  if(u.lens.x>0.0 && u.lens.w>0.0){
    return vec4f(encode(singularity(input.ndc,u.lens,u.flow)*u.zenith.w),1);
  }
  if(u.sea.x>0.0){
    let p=vec2f(input.ndc.x*0.5*u.sea.x,input.ndc.y*0.5+u.sea.y-0.5);
    let sunPos=vec2f((u.sea.z-0.5)*u.sea.x,u.sea.w);
    var scene:vec3f;
    if(p.y>=0.0){
      scene=skyscape(p,sunPos,u.travel.x,u.travel.y,u.horizon.rgb,u.zenith.rgb,u.cloud.x*u.cloud.w);
    }else{
      scene=seascape(vec2f(p.x,-p.y),sunPos,u.travel.x,u.travel.y,u.horizon.rgb,u.zenith.rgb);
    }
    return vec4f(encode(scene*u.zenith.w),1);
  }
  let near=world(u.inverseVP*vec4f(input.ndc,0,1));
  let far=world(u.inverseVP*vec4f(input.ndc,1,1));
  let dir=normalize(far-near);
  let y=dir.y;
  let grad=select(mix(u.horizon.rgb*0.72,u.ground.rgb,smoothstep(0.0,0.35,-y)),
    mix(u.horizon.rgb,u.zenith.rgb,pow(saturate(y),0.55)),y>=0.0);
  var color=(grad+u.horizon.rgb*(exp(-abs(y)*8.5)*0.22))*u.zenith.w;
  let l=normalize(u.sun.xyz);
  let c=saturate(dot(dir,l));
  let halo=(pow(c,10.0)*0.35+pow(c,72.0)*0.9)*u.light.w;
  let disc=smoothstep(cos(max(u.sun.w,0.005)),cos(max(u.sun.w*0.62,0.003)),c)*4.5;
  color+=u.light.rgb*((halo+disc)*smoothstep(-0.08,0.06,y));
  let cloud=clouds(dir,l,c);
  return vec4f(encode(mix(color,cloud.rgb,saturate(cloud.a))),1);
}
`;
