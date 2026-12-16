import { WGSL_LATTICE_NOISE } from './wgsl-lattice-noise';
import { WGSL_SURFACE } from './wgsl-surface';
import { WGSL_ENCODING } from './wgsl-common';
import { WGSL_DECAL_PATTERNS } from './wgsl-decal-patterns';
export const WGSL_DECAL = /* wgsl */ `
struct Decal{
  vp:mat4x4f,inverseVP:mat4x4f,model:mat4x4f,inverseModel:mat4x4f,
  color:vec4f,emission:vec4f,upOpacity:vec4f,sun:vec4f,light:vec4f,
  sky:vec4f,ground:vec4f,encoding:vec4f,viewport:vec4f,
}
@group(0) @binding(0) var<uniform> u:Decal;
@group(0) @binding(1) var sceneDepth:texture_depth_2d;
@group(0) @binding(2) var albedo:texture_2d<f32>;
@group(0) @binding(3) var linearSampler:sampler;
${WGSL_SURFACE}
${WGSL_ENCODING}
${WGSL_LATTICE_NOISE}
${WGSL_DECAL_PATTERNS}
const corners=array<vec3f,8>(
  vec3f(-1,-1,1),vec3f(1,-1,1),vec3f(1,1,1),vec3f(-1,1,1),
  vec3f(-1,-1,-1),vec3f(1,-1,-1),vec3f(1,1,-1),vec3f(-1,1,-1));
const indices=array<u32,36>(
  0,1,2,0,2,3,1,5,6,1,6,2,5,4,7,5,7,6,
  4,0,3,4,3,7,3,2,6,3,6,7,4,5,1,4,1,0);
@vertex fn vs_decal(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{
  return u.vp*u.model*vec4f(corners[indices[i]]*0.5,1);
}
@fragment fn fs_decal(@builtin(position) pos:vec4f)->@location(0) vec4f{return shadeDecal(pos).color;}
@fragment fn fs_decal_mrt(@builtin(position) pos:vec4f)->SurfaceOut{return shadeDecal(pos);}
fn shadeDecal(pos:vec4f)->SurfaceOut{
  let uv=pos.xy/max(u.viewport.xy,vec2f(1));
  let z=textureLoad(sceneDepth,vec2i(pos.xy),0);
  let h=u.inverseVP*vec4f(uv*vec2f(2,-2)+vec2f(-1,1),z,1);
  let world=h.xyz/max(abs(h.w),1e-5);
  let local=(u.inverseModel*vec4f(world,1)).xyz;
  let p=local.xz*2.0;
  let r=length(p);
  // Evaluate all quad derivatives before any fragment exits the volume.
  let width=fwidth(vec3f(r,abs(p.x),p.y));
  let dx=dpdx(local.xz);
  let dy=dpdy(local.xz);
  let n=cross(dpdx(world),-dpdy(world));
  if(z>=0.9998 || any(abs(local)>vec3f(0.5))){discard;}
  let up=normalize(u.upOpacity.xyz);
  let len=length(n);
  var normal=select(up,n/max(len,1e-6),len>1e-6);
  if(dot(normal,up)<0.0){normal=-normal;}
  let fade=u.ground.w;
  let slope=smoothstep(fade*0.45,max(fade,0.08)+0.25,saturate(dot(normal,up)));
  let mask=slope*(1.0-smoothstep(0.36,0.5,abs(local.y)));
  if(mask<=0.002){discard;}
  let stamp=evaluateStamp(p,r,width,dx,dy);
  let alpha=saturate(stamp.alpha*mask*u.upOpacity.w);
  let coverage=saturate(stamp.coverage*mask*u.upOpacity.w);
  if(max(alpha,coverage)<=0.002){discard;}
  let ambient=mix(u.ground.rgb,u.sky.rgb,normal.y*0.5+0.5)*u.sky.w;
  let direct=u.light.rgb*(u.sun.w*max(dot(normal,normalize(u.sun.xyz)),0.0)*0.68);
  let rgb=stamp.base*(ambient+direct)+u.emission.rgb*(u.emission.w*stamp.emission);
  return SurfaceOut(vec4f(max(encode(rgb),vec3f(0)),select(0.0,alpha,alpha>0.002)),
    packSurface(up,u.viewport.z,select(0.0,coverage,coverage>0.002)));
}
`;
