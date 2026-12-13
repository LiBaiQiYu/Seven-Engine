import { WGSL_CLOUDS } from './wgsl-clouds';
import { WGSL_ENCODING, WGSL_NOISE } from './wgsl-common';

export const WGSL_SKY = /* wgsl */ `
struct Sky{
  inverseVP:mat4x4f,
  sun:vec4f, light:vec4f, zenith:vec4f, horizon:vec4f, ground:vec4f,
  cloud:vec4f, encoding:vec4f,
}
@group(0) @binding(0) var<uniform> u:Sky;
${WGSL_ENCODING}
${WGSL_NOISE}
struct Out{ @builtin(position) position:vec4f, @location(0) ndc:vec2f }
@vertex fn vs_sky(@builtin(vertex_index) i:u32)->Out{
  let p=vec2f(f32((i<<1u)&2u),f32(i&2u))*2.0-1.0;
  return Out(vec4f(p,1,1),p);
}
${WGSL_CLOUDS}
fn world(p:vec4f)->vec3f{
  return p.xyz/max(abs(p.w),1e-5)*select(1.0,-1.0,p.w<0.0);
}
@fragment fn fs_sky(input:Out)->@location(0) vec4f{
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
