import { WGSL_SSR_RESOLVE } from './wgsl-ssr-resolve';
export const WGSL_SSR = /* wgsl */ `
struct Params{
 view:mat4x4f, projection:mat4x4f, inverse:mat4x4f, previous:mat4x4f,
 eye:vec4f, planes:vec4f, ray:vec4f, jitter:vec4f, resolve:vec4f,
}
@group(0) @binding(0) var<uniform> u:Params;
@group(0) @binding(1) var linearSampler:sampler;
@group(0) @binding(2) var src:texture_2d<f32>;
@group(0) @binding(3) var surface:texture_2d<f32>;
@group(0) @binding(4) var depth:texture_depth_2d;
@group(0) @binding(5) var pyramid:texture_2d<f32>;
@group(0) @binding(6) var history:texture_2d<f32>;
struct Out{@builtin(position) pos:vec4f,@location(0) uv:vec2f}
@vertex fn vs_ssr(@builtin(vertex_index) i:u32)->Out{
 let uv=vec2f(f32((i<<1u)&2u),f32(i&2u));
 return Out(vec4f(uv*vec2f(2,-2)+vec2f(-1,1),0,1),uv);
}
fn normal(s:vec2f)->vec3f{
 let p=s*2.0-1.0;
 let z=1.0-abs(p.x)-abs(p.y);
 let t=saturate(-z);
 return normalize(vec3f(p+select(vec2f(t),vec2f(-t),p>=vec2f(0)),z));
}
fn world(uv:vec2f,d:f32)->vec3f{
 let h=u.inverse*vec4f(uv*vec2f(2,-2)+vec2f(-1,1),d,1);
 return h.xyz/select(h.w,1e-5,abs(h.w)<1e-5);
}
fn project(p:vec3f)->vec3f{
 let c=u.projection*vec4f(p,1);
 return c.xyz/select(c.w,1e-5,abs(c.w)<1e-5)*vec3f(0.5,-0.5,1)+vec3f(0.5,0.5,0);
}
fn linear(d:f32)->f32{
 let n=max(u.planes.x,0.001);
 let f=max(u.planes.y,n+0.01);
 return select(2.0*n*f/max(f+n-(2.0*d-1.0)*(f-n),0.0001),mix(n,f,d),u.planes.z>0.5);
}
fn pixel(uv:vec2f,size:vec2u)->vec2i{
 let xy=vec2i(vec2f(uv.x,1.0-uv.y)*vec2f(size));
 return clamp(vec2i(xy.x,i32(size.y)-1-xy.y),vec2i(0),vec2i(size)-1);
}
fn sceneDepth(uv:vec2f)->f32{return textureLoad(depth,pixel(uv,textureDimensions(depth)),0);}
fn readSurface(uv:vec2f)->vec4f{return textureSampleLevel(surface,linearSampler,uv,0);}
fn read(uv:vec2f)->vec4f{return textureSampleLevel(src,linearSampler,uv,0);}
fn noise(p:vec2f)->f32{return fract(52.9829189*fract(dot(p,vec2f(0.06711056,0.00583715))));}
fn clipAxis(p:f32,d:f32,lo:f32,hi:f32)->f32{
 if(abs(d)<=1e-6){return 1.0;}
 return (select(lo,hi,d>0.0)-p)/d;
}
fn hitWeight(hit:vec3f,prev:f32,dir:vec3f)->f32{
 let d=sceneDepth(hit.xy);
 let z=linear(d);
 let rayZ=linear(hit.z);
 let diff=rayZ-z;
 let thick=u.ray.y*(1.0+z*0.022);
 if(d>=0.9994||min(prev,rayZ)>z+0.06||diff< -0.04||diff>=thick){return 0.0;}
 let s=readSurface(hit.xy);
 if(s.b<0.015&&s.a<0.01){return 0.0;}
 let neutral=all(abs(s.rg-0.5)<vec2f(0.01))&&s.b>0.98;
 let face=select(1.0-smoothstep(0.42,0.72,dot(dir,normal(s.rg))),1.0,neutral);
 return face*(1.0-smoothstep(thick*0.62,thick,max(diff,0.0)));
}
@fragment fn fs_trace(i:Out)->@location(0) vec4f{
 let size=vec2i(textureDimensions(depth));
 // Resolve exact half-resolution ties on the same bottom-left grid as WebGL2.
 let traceSize=vec2i(vec2f(u.eye.w,u.jitter.z));
 let center=vec2i(vec2f(i.pos.x,u.jitter.z-i.pos.y)*2.0)*size/(traceSize*2);
 let d=textureLoad(depth,clamp(vec2i(center.x,size.y-1-center.y),vec2i(0),size-1),0);
 let s=readSurface(i.uv);
 if(d>=0.9997||s.a<=0.005||s.b>u.ray.z){return vec4f(0);}
 let pos=(u.view*vec4f(world(i.uv,d),1)).xyz;
 let rot=mat3x3f(u.view[0].xyz,u.view[1].xyz,u.view[2].xyz);
 let n=normalize(rot*normal(s.rg));
 var dir=reflect(normalize(pos),n);
 let seed=vec2f(i.pos.x,u.jitter.z-i.pos.y)+u.jitter.xy;
 let r=noise(seed);
 if(s.b>0.065){
   let right=normalize(cross(select(vec3f(1,0,0),vec3f(0,1,0),abs(dir.y)<0.9),dir));
   let phi=r*6.2831853;
   dir=normalize(dir+(right*cos(phi)+cross(dir,right)*sin(phi))*(sqrt(noise(seed+vec2f(37,17)))*s.b*s.b*0.24));
 }
 let back=1.0-smoothstep(0.35,0.82,dir.z);
 if(back<=0.001){return vec4f(0);}
 let origin=pos+n*(0.028+abs(pos.z)*0.0065);
 let nearZ= -max(u.planes.x,0.05)-0.02;
 var len=u.ray.x;
 if(origin.z+dir.z*len>nearZ){len=max(0.05,(nearZ-origin.z)/max(dir.z,1e-4));}
 let start=project(origin);
 let delta=project(origin+dir*len)-start;
 let limit=min(min(1.0,clipAxis(start.x,delta.x,0.001,0.999)),min(clipAxis(start.y,delta.y,0.001,0.999),clipAxis(start.z,delta.z,0.0001,0.9998)));
 let ray=delta*limit;
 let pixels=length(ray.xy*vec2f(textureDimensions(depth)));
 if(limit<=1e-4||pixels<1.5){return vec4f(0);}
 let steps=clamp(i32(u.planes.w),12,96);
 let base=1.0/f32(steps);
 var prev=1.5/pixels;
 var prevZ=linear(start.z+ray.z*prev);
 var t=max(prev,base*(0.45+0.55*r));
 let maxMip=min(4,i32(textureNumLevels(pyramid))-1);
 var mip=select(0,min(2,maxMip),u.jitter.w>0.5);
 for(var j=0;j<steps;j++){
   let p=start+ray*t;
   if(t>1.0||any(p.xy<=vec2f(0.001))||any(p.xy>=vec2f(0.999))||p.z<=0.0||p.z>=0.9998){break;}
   var cell:f32;
   if(u.jitter.w>0.5){cell=textureLoad(pyramid,pixel(p.xy,textureDimensions(pyramid,mip)),mip).r;}
   else{cell=sceneDepth(p.xy);}
   let z=linear(p.z);
   if(p.z<cell){
     prev=t;prevZ=z;t+=base*(1.0+f32(mip)*0.85);
     if(u.jitter.w>0.5){mip=min(maxMip,mip+1);}
     continue;
   }
   if(mip>0){
     mip--;t=prev+base*(0.5+f32(mip)*0.45);continue;
   }
   let scene=linear(cell);
   let thick=u.ray.y*(1.0+scene*0.022);
   if(cell<0.9994&&min(prevZ,z)<=scene+0.08&&z>=scene&&z-scene<max(thick*2.0,abs(z-prevZ)*1.35+thick)){
     var lo=prev;var hi=t;
     for(var k=0;k<5;k++){
       let mid=0.5*(lo+hi);
       let q=start+ray*mid;
       if(q.z>=sceneDepth(q.xy)){hi=mid;}else{lo=mid;}
     }
     let hit=start+ray*hi;
     let quality=hitWeight(hit,prevZ,normalize(transpose(rot)*dir));
     if(quality>0.02){
       let edge=min(hit.xy,1.0-hit.xy);
       let fade=smoothstep(0.0,max(u.ray.w,0.01),min(edge.x,edge.y))*(1.0-smoothstep(0.72,1.0,hi*limit));
       let rough=1.0-smoothstep(u.ray.z*0.72,u.ray.z,s.b);
       return vec4f(clamp(read(hit.xy).rgb,vec3f(0),vec3f(12)),saturate(fade*back*rough*quality));
     }
   }
   prev=t;prevZ=z;t+=base;
 }
 return vec4f(0);
}
${WGSL_SSR_RESOLVE}
`;
