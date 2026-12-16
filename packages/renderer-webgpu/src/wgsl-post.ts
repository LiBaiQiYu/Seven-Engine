import { WGSL_DOF } from './wgsl-dof';
import { WGSL_DEPTH_LOAD } from './wgsl-caustics';
import { WGSL_HIZ_DEBUG } from './hiz';
import { WGSL_SURFACE_DEBUG } from './wgsl-surface';
import { WGSL_UNDERWATER } from './wgsl-underwater';
import { WGSL_WARP } from './wgsl-distortion';
import { WGSL_PAPER } from './wgsl-paper';
import { WGSL_TONEMAP } from './wgsl-common';
export const WGSL_POST = /* wgsl */ `
struct Settings {
  tone:vec4f, grade:vec4f, bloom:vec4f, lens:vec4f, lut:vec4f,ring:vec4f,
inverseVP:mat4x4f,eye:vec4f,sun:vec4f,light:vec4f,fog:vec4f,deep:vec4f,absorption:vec4f,caustic:vec4f,depthInfo:vec4f,
  dof:vec4f,dofCamera:vec4f,
}
@group(0) @binding(0) var src:texture_2d<f32>;
@group(0) @binding(1) var linearSampler:sampler;
@group(0) @binding(2) var<uniform> u:Settings;
@group(0) @binding(3) var glow:texture_2d<f32>;
@group(0) @binding(4) var lutA:texture_2d<f32>;
@group(0) @binding(5) var lutB:texture_2d<f32>;
struct Out{ @builtin(position) clip:vec4f, @location(0) uv:vec2f }
@vertex fn vs_post(@builtin(vertex_index) i:u32)->Out{
  let uv=vec2f(f32((i<<1u)&2u),f32(i&2u));
  return Out(vec4f(uv*vec2f(2,-2)+vec2f(-1,1),0,1),uv);
}
fn readColor(p:vec2f)->vec3f{return textureSampleLevel(src,linearSampler,p,0).rgb;}
${WGSL_TONEMAP}
${WGSL_SURFACE_DEBUG}
${WGSL_HIZ_DEBUG}
${WGSL_WARP}
@group(0) @binding(6) var sceneDepth:texture_depth_2d;
${WGSL_DEPTH_LOAD}
${WGSL_UNDERWATER}
${WGSL_DOF}
@fragment fn fs_extract(input:Out)->@location(0) vec4f{
  let hdr=clamp(readColor(input.uv),vec3f(0),vec3f(12));
  let brightness=max(max(hdr.r,hdr.g),hdr.b);
  let knee=max(u.bloom.x*0.35,0.05);
  let soft=clamp(brightness-u.bloom.x+knee,0.0,2.0*knee);
  let weight=max(soft*soft/(4.0*knee),brightness-u.bloom.x)/max(brightness,0.0001);
  return vec4f(hdr*weight,1);
}
fn blur(p:vec2f,axis:vec2f)->vec4f{
  let d=axis*u.bloom.z/vec2f(textureDimensions(src));
  var sum=readColor(p)*0.227027;
  sum+=(readColor(p+d*1.384615)+readColor(p-d*1.384615))*0.316216;
  sum+=(readColor(p+d*3.230769)+readColor(p-d*3.230769))*0.070270;
  return vec4f(sum,1);
}
@fragment fn fs_horizontal(input:Out)->@location(0) vec4f{return blur(input.uv,vec2f(1,0));}
@fragment fn fs_vertical(input:Out)->@location(0) vec4f{return blur(input.uv,vec2f(0,1));}

fn lookup(tex:texture_2d<f32>,color:vec3f)->vec3f{
  let size=max(2.0,u.lut.x);
  let pos=color*(size-1.0);
  let uv=(pos.xy+0.5)/size;
  let slice=floor(pos.z);
  let a=vec2f((slice+uv.x)/size,uv.y);
  let b=vec2f((min(slice+1.0,size-1.0)+uv.x)/size,uv.y);
  return mix(textureSampleLevel(tex,linearSampler,a,0).rgb,textureSampleLevel(tex,linearSampler,b,0).rgb,fract(pos.z));
}
${WGSL_PAPER}
@fragment fn fs_composite(input:Out)->@location(0) vec4f{
  let uv=input.uv;
  let centered=uv*2.0-1.0;
  let radius=dot(centered,centered);
  var hdr=readColor(uv);
  // CAS only affects presentation. Keep the temporal feedback unsharpened.
  if(u.bloom.w>0.001){
    let t=1.0/vec2f(textureDimensions(src));
    let dx=vec2f(t.x,0);
    let dy=vec2f(0,t.y);
    let n=readColor(clamp(uv-dy,vec2f(0.001),vec2f(0.999)));
    let s=readColor(clamp(uv+dy,vec2f(0.001),vec2f(0.999)));
    let e=readColor(clamp(uv+dx,vec2f(0.001),vec2f(0.999)));
    let w=readColor(clamp(uv-dx,vec2f(0.001),vec2f(0.999)));
    let lo=min(hdr,min(min(n,s),min(e,w)));
    let hi=max(hdr,max(max(n,s),max(e,w)));
    let amp=saturate(min(lo,max(2.0-hi,vec3f(0)))/max(hi,vec3f(1e-4)));
    let weight=sqrt(amp)*(-0.19*saturate(u.bloom.w));
    hdr=max((hdr+(n+s+e+w)*weight)/max(1.0+4.0*weight,vec3f(0.1)),vec3f(0));
  }
  if(u.lens.x>0.001){
    let offset=centered*(radius*u.lens.x*0.009);
    let r=readColor(clamp(uv+offset,vec2f(0.001),vec2f(0.999))).r;
    let b=readColor(clamp(uv-offset,vec2f(0.001),vec2f(0.999))).b;
    hdr=vec3f(mix(hdr.r,r,0.85),hdr.g,mix(hdr.b,b,0.85));
  }
  if(u.bloom.y>0.0){hdr+=textureSampleLevel(glow,linearSampler,uv,0).rgb*u.bloom.y;}
  let temp=u.grade.z;
  let tint=u.grade.w;
  if(abs(temp)>0.001 || abs(tint)>0.001){
    hdr*=max(vec3f(1.0+temp*0.16+tint*0.06,1.0-tint*0.1,1.0-temp*0.16+tint*0.06),vec3f(0.4));
  }
  var x=max(hdr*u.tone.y,vec3f(0));
  if(u.tone.x==1.0){x=toneMapReinhard(x);}
  if(u.tone.x==2.0){x=toneMapAces(x);}
  x=max((x-0.5)*u.tone.w+0.5,vec3f(0));
  x=mix(vec3f(dot(x,vec3f(0.2126,0.7152,0.0722))),x,u.grade.x);
  x*=clamp(1.0-radius*u.grade.y*0.45,0.25,1.0);
  if(abs(u.tone.z-2.2)<0.01){
    let cx=saturate(x);
    x=select(cx*12.92,1.055*pow(max(cx,vec3f(0.0031308)),vec3f(1.0/2.4))-0.055,cx>vec3f(0.0031308));
  }else{
    x=pow(saturate(x),vec3f(1.0/max(u.tone.z,0.1)));
  }
  if(u.lut.y>0.001){
    var graded=lookup(lutA,x);
    if(u.lut.z>0.001){graded=mix(graded,lookup(lutB,x),saturate(u.lut.z));}
    x=mix(x,graded,saturate(u.lut.y));
  }
  if(u.lens.y>0.001){
    let coord=vec2f(input.clip.x,u.lens.w-input.clip.y)+fract(u.lens.z*vec2f(17.3,31.7))*vec2f(251,197);
    var p=fract(coord.xyx*0.1031);
    p+=dot(p,p.yzx+33.33);
    x=saturate(x+(fract((p.x+p.y)*p.z)-0.5)*u.lens.y);
  }
  if(u.lut.w>0.0){x=mix(x,drawing(vec2f(uv.x,1.0-uv.y),vec2f(textureDimensions(src))),min(1.0,u.lut.w));}
  return vec4f(x,1);
}
fn luma(c:vec3f)->f32{return dot(c,vec3f(0.299,0.587,0.114));}
@fragment fn fs_fxaa(input:Out)->@location(0) vec4f{
  let p=input.uv;
  let t=1.0/vec2f(textureDimensions(src));
  let nw=luma(readColor(p-t));
  let ne=luma(readColor(p+vec2f(t.x,-t.y)));
  let sw=luma(readColor(p+vec2f(-t.x,t.y)));
  let se=luma(readColor(p+t));
  let rgb=readColor(p);
  let m=luma(rgb);
  let lo=min(m,min(min(nw,ne),min(sw,se)));
  let hi=max(m,max(max(nw,ne),max(sw,se)));
  if(hi-lo<max(0.0312,hi*0.125)){return vec4f(rgb,1);}
  let axis=vec2f((sw+se)-(nw+ne),(nw+sw)-(ne+se));
  let reduce=max((nw+ne+sw+se)*0.03125,0.0078125);
  let d=clamp(axis/(min(abs(axis.x),abs(axis.y))+reduce),vec2f(-8),vec2f(8))*t;
  let a=0.5*(readColor(p-d/6.0)+readColor(p+d/6.0));
  let b=a*0.5+0.25*(readColor(p-d*0.5)+readColor(p+d*0.5));
  let value=luma(b);
  return vec4f(select(b,a,value<lo || value>hi),1);
}
`;
