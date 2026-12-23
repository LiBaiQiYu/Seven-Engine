import type { PostProcessConfig, PostProcessOverlayInput } from '@ure/renderer-core';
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
  overlayParams:vec4f,overlayPaper:vec4f,overlayGrid:vec4f,overlayInk:vec4f,
  whiteBalance:vec4f,lift:vec4f,gradeGamma:vec4f,gain:vec4f,
}
@group(0) @binding(0) var src:texture_2d<f32>;
@group(0) @binding(1) var linearSampler:sampler;
@group(0) @binding(2) var<uniform> u:Settings;
@group(0) @binding(3) var glow:texture_2d<f32>;
@group(0) @binding(4) var lutA:texture_2d<f32>;
@group(0) @binding(5) var lutB:texture_2d<f32>;
@group(0) @binding(7) var overlayTex:texture_2d<f32>;
struct MotionData{invVP:mat4x4f,prevVP:mat4x4f,params:vec4f}
@group(0) @binding(8) var<uniform> motion:MotionData;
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
@fragment fn fs_bloom_downsample(input:Out)->@location(0) vec4f{
  let d=vec2f(0.5)/vec2f(textureDimensions(src));
  var sum=readColor(input.uv+vec2f(-d.x,-d.y));
  sum+=readColor(input.uv+vec2f(d.x,-d.y));
  sum+=readColor(input.uv+vec2f(-d.x,d.y));
  sum+=readColor(input.uv+vec2f(d.x,d.y));
  return vec4f(sum*0.25,1);
}
@fragment fn fs_bloom_merge(input:Out)->@location(0) vec4f{
  let base=textureSampleLevel(src,linearSampler,input.uv,0).rgb;
  let d=vec2f(0.5)/vec2f(textureDimensions(glow));
  var add=textureSampleLevel(glow,linearSampler,input.uv+vec2f(-d.x,-d.y),0).rgb;
  add+=textureSampleLevel(glow,linearSampler,input.uv+vec2f(d.x,-d.y),0).rgb;
  add+=textureSampleLevel(glow,linearSampler,input.uv+vec2f(-d.x,d.y),0).rgb;
  add+=textureSampleLevel(glow,linearSampler,input.uv+vec2f(d.x,d.y),0).rgb;
  return vec4f(base+add*(0.25*u.bloom.x),1);
}
@fragment fn fs_motion_blur(input:Out)->@location(0) vec4f{
  let uv=input.uv;
  let center=textureSampleLevel(src,linearSampler,uv,0);
  let depth=min(textureLoad(sceneDepth,vec2i(input.clip.xy),0),1.0);
  let shutter=clamp(motion.params.x,0.0,1.0);
  let sampleCount=clamp(i32(floor(motion.params.y+0.5)),2,16);
  if(shutter<=0.0001){return center;}
  let ndc=vec2f(uv.x*2.0-1.0,1.0-uv.y*2.0);
  let world=motion.invVP*vec4f(ndc,depth,1.0);
  let worldPos=world.xyz/max(abs(world.w),1e-5);
  let prev=motion.prevVP*vec4f(worldPos,1.0);
  if(prev.w<=0.0001){return center;}
  let prevNdc=prev.xy/prev.w;
  let prevUv=vec2f(prevNdc.x*0.5+0.5,-prevNdc.y*0.5+0.5);
  let rawVelocity=uv-prevUv;
  let speed=length(rawVelocity);
  if(speed<1e-5){return center;}
  let velocity=select(rawVelocity,rawVelocity*motion.params.z/speed,speed>motion.params.z);
  let ign=fract(52.9829189*fract(dot(input.clip.xy,vec2f(0.06711056,0.00583715))));
  var acc=vec3f(0.0);
  let countF=f32(sampleCount);
  for(var i=0;i<sampleCount;i++){
    let t=((f32(i)+ign)/countF-0.5)*shutter;
    let suv=clamp(uv+velocity*t,vec2f(0.001),vec2f(0.999));
    acc+=textureSampleLevel(src,linearSampler,suv,0).rgb;
  }
  return vec4f(acc/countF,center.a);
}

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
  hdr*=max(u.whiteBalance.rgb,vec3f(0.05));
  var x=max(hdr*u.tone.y,vec3f(0));
  if(u.tone.x==1.0){x=toneMapReinhard(x);}
  if(u.tone.x==2.0){x=toneMapAces(x);}
  if(u.tone.x==3.0){x=toneMapAgx(x);}
  if(u.tone.x==4.0){x=toneMapNeutral(x);}
  x=max(x*u.gain.rgb+u.lift.rgb*(1.0-x),vec3f(0));
  x=pow(x,vec3f(1.0)/max(u.gradeGamma.rgb,vec3f(0.05)));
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
  if(u.overlayParams.x>0.5){
    let ov=textureSampleLevel(overlayTex,linearSampler,uv,0);
    var sheet:vec3f;
    if(u.overlayParams.z>0.5){
      let cssPx=input.clip.xy/max(u.overlayParams.w,1.0);
      let g5=select(0.0,0.12,fract(cssPx.x/5.0)<=0.2 || fract(cssPx.y/5.0)<=0.2);
      let g25=select(0.0,0.22,fract(cssPx.x/25.0)<=0.04 || fract(cssPx.y/25.0)<=0.04);
      let g50=select(0.0,0.35,fract(cssPx.x/50.0)<=0.02 || fract(cssPx.y/50.0)<=0.02);
      let line=max(g5,max(g25,g50));
      let paper=mix(u.overlayPaper.rgb,u.overlayGrid.rgb,line);
      let fg=select(ov.rgb,u.overlayInk.rgb,u.overlayPaper.w>0.5);
      sheet=mix(paper,fg,saturate(ov.a*u.overlayGrid.w));
    }else{
      sheet=mix(x,ov.rgb,saturate(ov.a));
    }
    x=mix(sheet,x,saturate(u.overlayParams.y));
  }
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

/** Pack optional dual-scene overlay / drafting-sheet reveal uniforms (16 floats, ADR-0111). */
export function packPostOverlayUniforms(
  d: Float32Array,
  offset: number,
  overlay: PostProcessOverlayInput | null | undefined,
  hasOverlay: boolean,
): void {
  const active = Boolean(overlay && hasOverlay);
  d[offset] = active ? 1 : 0;
  d[offset + 1] = overlay ? overlay.reveal : 1;
  d[offset + 2] = overlay?.paperGrid ? 1 : 0;
  d[offset + 3] = Math.max(1, overlay?.gridDpr ?? 1);
  const pc = overlay?.paperColor ?? [0.945, 0.941, 0.91];
  const gc = overlay?.gridColor ?? [0.435, 0.561, 0.416];
  const ic = overlay?.inkColor;
  d[offset + 4] = pc[0];
  d[offset + 5] = pc[1];
  d[offset + 6] = pc[2];
  d[offset + 7] = ic ? 1 : 0;
  d[offset + 8] = gc[0];
  d[offset + 9] = gc[1];
  d[offset + 10] = gc[2];
  d[offset + 11] = overlay?.inkOpacity ?? 0.85;
  d[offset + 12] = ic ? ic[0] : 0;
  d[offset + 13] = ic ? ic[1] : 0;
  d[offset + 14] = ic ? ic[2] : 0;
  d[offset + 15] = 0;
}

/** Pack linear white-balance RGB and Lift/Gamma/Gain color grading (16 floats, ADR-0122). */
export function packPostGradeUniforms(d: Float32Array, offset: number, c: PostProcessConfig): void {
  const wb = c.whiteBalance ?? [1, 1, 1];
  const lf = c.lift ?? [0, 0, 0];
  const gg = c.gradeGamma ?? [1, 1, 1];
  const gn = c.gain ?? [1, 1, 1];
  d[offset] = wb[0];
  d[offset + 1] = wb[1];
  d[offset + 2] = wb[2];
  d[offset + 3] = 0;
  d[offset + 4] = lf[0];
  d[offset + 5] = lf[1];
  d[offset + 6] = lf[2];
  d[offset + 7] = 0;
  d[offset + 8] = gg[0];
  d[offset + 9] = gg[1];
  d[offset + 10] = gg[2];
  d[offset + 11] = 0;
  d[offset + 12] = gn[0];
  d[offset + 13] = gn[1];
  d[offset + 14] = gn[2];
  d[offset + 15] = 0;
}
