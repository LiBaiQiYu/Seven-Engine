/**
 * Built-in WGSL shaders for the `@ure/renderer-webgpu` backend prototype (ADR-0001, ADR-0011).
 * Uses WebGPU right-handed Y-up coordinates and `zero-to-one` NDC clip depth `[0, 1]`.
 */

import { WGSL_SHADOW_CLIPPING } from './wgsl-clipping';
import { WGSL_DISSOLVE } from './wgsl-dissolve';
import { WGSL_VERTEX_STREAMS } from './wgsl-vertex';
export { WGSL_PBR_SHADER } from './wgsl-pbr';

export const WGSL_SHADOW_DEPTH_SHADER = /* wgsl */ `
${WGSL_VERTEX_STREAMS}
${WGSL_DISSOLVE}
struct ShadowOut { @builtin(position) clip:vec4f, @location(0) world:vec3f, @location(1) uv:vec2f }
struct ShadowUniforms {
  lightViewProjection : mat4x4<f32>,
  model               : mat4x4<f32>,
  dissolve:vec4f,
  wind:FoliageWind,
  fParams:vec4f,
  fLiftA:vec4f,
  fLiftB:vec4f,
  fWing:vec4f,
  fWingOut:vec4f,
  fPivot:vec4f,
  fSpan:vec4f,
  fChord:vec4f,
  fPal:array<mat3x3f,4>,
  ext:array<vec4f,8>,clipMeta:vec4f,clipPlanes:array<vec4f,4>,
};
struct ShadowMaskUniforms {
  uvTransform:vec4f,
  mask:vec4f,
};

@group(0) @binding(0) var<uniform> shadowU : ShadowUniforms;
@group(0) @binding(1) var shadowBaseMap : texture_2d<f32>;
@group(0) @binding(2) var shadowBaseSampler : sampler;
@group(0) @binding(3) var<uniform> shadowMaskU : ShadowMaskUniforms;

/*__URE_EXT_VS_HEADER__*/
fn applyExtShadowVertex(localPos:vec3f,worldPos:vec3f,uv:vec2f,model:mat4x4f)->vec3f{
  var extOut=worldPos;
  /*__URE_EXT_VS_HOOK__*/
  return extOut;
}
@vertex
fn vs_shadow(@location(0) position : vec3<f32>) -> ShadowOut {
  let w=applyExtShadowVertex(position,foliageWorld(shadowU.model,vec4f(position,1),shadowU.wind).xyz,vec2f(0),shadowU.model);
  return shadowClip(vec4f(w,1),vec2f(0));
}
@vertex fn vs_shadow_skinned(@location(0) position:vec3f,s:Skin)->ShadowOut{
  let lp=skinMatrix(s)*vec4f(position,1);
  let w=applyExtShadowVertex(lp.xyz,foliageWorld(shadowU.model,lp,shadowU.wind).xyz,vec2f(0),shadowU.model);
  return shadowClip(vec4f(w,1),vec2f(0));
}
@vertex fn vs_shadow_instanced(@location(0) position:vec3f,i:Instance)->ShadowOut{
  let m=instanceModel(i);
  let w=applyExtShadowVertex(position,foliageWorld(m,vec4f(position,1),shadowU.wind).xyz,vec2f(0),m);
  return shadowClip(vec4f(w,1),vec2f(0));
}
@vertex fn vs_shadow_instanced_vat(@location(0) position:vec3f,i:Instance,s:Skin,a:InstanceAnim)->ShadowOut{
  let lp=vatSkinMatrix(s,a.anim)*vec4f(position,1);
  let m=instanceModel(i);
  let w=applyExtShadowVertex(lp.xyz,foliageWorld(m,lp,shadowU.wind).xyz,vec2f(0),m);
  return shadowClip(vec4f(w,1),vec2f(0));
}
@vertex
fn vs_shadow_mask(@location(0) position:vec3f,@location(2) uv:vec2f)->ShadowOut{
  let uvt=uv*shadowMaskU.uvTransform.xy+shadowMaskU.uvTransform.zw;
  let w=applyExtShadowVertex(position,foliageWorld(shadowU.model,vec4f(position,1),shadowU.wind).xyz,uvt,shadowU.model);
  return shadowClip(vec4f(w,1),uvt);
}
@vertex fn vs_shadow_skinned_mask(@location(0) position:vec3f,@location(2) uv:vec2f,s:Skin)->ShadowOut{
  let lp=skinMatrix(s)*vec4f(position,1);
  let uvt=uv*shadowMaskU.uvTransform.xy+shadowMaskU.uvTransform.zw;
  let w=applyExtShadowVertex(lp.xyz,foliageWorld(shadowU.model,lp,shadowU.wind).xyz,uvt,shadowU.model);
  return shadowClip(vec4f(w,1),uvt);
}
@vertex fn vs_shadow_instanced_mask(@location(0) position:vec3f,@location(2) uv:vec2f,i:Instance)->ShadowOut{
  let m=instanceModel(i);
  let uvt=uv*shadowMaskU.uvTransform.xy+shadowMaskU.uvTransform.zw;
  let w=applyExtShadowVertex(position,foliageWorld(m,vec4f(position,1),shadowU.wind).xyz,uvt,m);
  return shadowClip(vec4f(w,1),uvt);
}
@vertex fn vs_shadow_instanced_vat_mask(@location(0) position:vec3f,@location(2) uv:vec2f,i:Instance,s:Skin,a:InstanceAnim)->ShadowOut{
  let lp=vatSkinMatrix(s,a.anim)*vec4f(position,1);
  let m=instanceModel(i);
  let uvt=uv*shadowMaskU.uvTransform.xy+shadowMaskU.uvTransform.zw;
  let w=applyExtShadowVertex(lp.xyz,foliageWorld(m,lp,shadowU.wind).xyz,uvt,m);
  return shadowClip(vec4f(w,1),uvt);
}
fn shadowClip(world:vec4f,uv:vec2f)->ShadowOut{
  let clip=shadowU.lightViewProjection * world;
  return ShadowOut(vec4f(clip.xy,0.5*(clip.z+clip.w),clip.w),world.xyz,uv);
}
fn featherShadowRot(v:vec3f,k:vec3f,c:f32,s:f32)->vec3f{
  return v*c+cross(k,v)*s+k*dot(k,v)*(1.0-c);
}
fn featherShadowLift(i:i32)->f32{
  let k=clamp(i,0,7);
  if(k==0){return shadowU.fLiftA.x;}
  if(k==1){return shadowU.fLiftA.y;}
  if(k==2){return shadowU.fLiftA.z;}
  if(k==3){return shadowU.fLiftA.w;}
  if(k==4){return shadowU.fLiftB.x;}
  if(k==5){return shadowU.fLiftB.y;}
  if(k==6){return shadowU.fLiftB.z;}
  return shadowU.fLiftB.w;
}
fn featherShadowSwing(v:vec3f,right:bool)->vec3f{
  let a=select(vec2f(-shadowU.fWingOut.x,shadowU.fWingOut.y),vec2f(shadowU.fWingOut.z,-shadowU.fWingOut.w),right);
  let mm=vec3f(select(1.0,-1.0,right),1.0,1.0);
  let swung=featherShadowRot(v,shadowU.fSpan.xyz*mm,cos(a.y),sin(a.y));
  return featherShadowRot(swung,shadowU.fChord.xyz*mm,cos(a.x),sin(a.x));
}
fn featherShadowDeform(position:vec3f,normalIn:vec3f,root:vec4f,hinge:vec4f,data:vec4f)->vec3f{
  let rand=root.w;
  let rawCoord=hinge.w;
  let coord=clamp(rawCoord,0.0,1.0)*7.0;
  let fi=i32(min(floor(min(coord,6.0)),6.0));
  let wave=mix(featherShadowLift(fi),featherShadowLift(fi+1),coord-f32(fi));
  let channel=data.y;
  var ang=data.x*(shadowU.fParams.x+wave)*(0.6+0.8*rand);
  if(channel>0.5 && channel<1.5){ang+=shadowU.fParams.y;}
  if(channel>1.5 && channel<2.5){ang+=shadowU.fParams.z;}
  let rest=rawCoord>1.5 && rawCoord<3.5;
  let real=rawCoord>3.5;
  let right=(rawCoord>2.5 && rawCoord<3.5) || rawCoord>4.5;
  let spread=select(shadowU.fWing.x,shadowU.fWing.y,right);
  let unfold=smoothstep(0.03,0.35,spread);
  let beat=1.0-smoothstep(1.2,1.6,spread);
  if(rest){ang+=select(shadowU.fWing.z,shadowU.fWing.w,right)*(0.5+rand);}
  let c=cos(ang);
  let s=sin(ang);
  let rootP=root.xyz;
  let hingeV=hinge.xyz;
  let nIn=normalize(normalIn);
  var transformed=select(
    rootP+featherShadowRot(position-rootP,hingeV,c,s),
    position+nIn*max(ang,-0.1)*0.05,
    channel>3.5);
  if(rest){
    let pivot=vec3f(select(shadowU.fPivot.x,-shadowU.fPivot.x,right),shadowU.fPivot.y,shadowU.fPivot.z);
    transformed=pivot+featherShadowSwing(transformed-pivot,right);
    transformed=mix(transformed,rootP-nIn*0.03,unfold);
  }
  if(real){transformed=mix(rootP,transformed,unfold*beat);}
  return transformed;
}
@vertex fn vs_feather_shadow(
  @location(0) position:vec3f, @location(1) normal:vec3f, @location(2) uv:vec2f,
  @location(7) root:vec4f, @location(8) hinge:vec4f, @location(9) data:vec4f,
)->ShadowOut{
  let deformed=featherShadowDeform(position,normal,root,hinge,data);
  return shadowClip(shadowU.model*vec4f(deformed,1.0),uv);
}
@vertex fn vs_feather_shadow_skinned(
  @location(0) position:vec3f, @location(1) normal:vec3f, @location(2) uv:vec2f,
  @location(7) root:vec4f, @location(8) hinge:vec4f, @location(9) data:vec4f, s:Skin,
)->ShadowOut{
  let deformed=featherShadowDeform(position,normal,root,hinge,data);
  let local=skinMatrix(s)*vec4f(deformed,1.0);
  return shadowClip(shadowU.model*local,uv);
}
${WGSL_SHADOW_CLIPPING}
@fragment fn fs_shadow_dissolve(input:ShadowOut){
  if(shadowU.dissolve.x>0.001 && dissolveDistance(input.world,shadowU.dissolve.xy)<0.0){discard;}
  if(isShadowClipped(input.world)){discard;}
}
@fragment fn fs_shadow_mask(input:ShadowOut){
  if(shadowMaskU.mask.x>0.0){
    let a=shadowMaskU.mask.y*textureSample(shadowBaseMap,shadowBaseSampler,input.uv).a;
    if(a<shadowMaskU.mask.x){discard;}
  }
  if(shadowU.dissolve.x>0.001){
    if(dissolveDistance(input.world,shadowU.dissolve.xy)<0.0){discard;}
  }
  if(isShadowClipped(input.world)){discard;}
}
`;

export const WGSL_DEBUG_LINE_SHADER = /* wgsl */ `
struct LineUniforms {
  viewProjection : mat4x4<f32>,
};

@group(0) @binding(0) var<uniform> lineU : LineUniforms;

struct LineVertexIn {
  @location(0) position : vec3<f32>,
  @location(1) color    : vec4<f32>,
};

struct LineVertexOut {
  @builtin(position) clipPos : vec4<f32>,
  @location(0) color         : vec4<f32>,
};

@vertex
fn vs_line(input : LineVertexIn) -> LineVertexOut {
  var out : LineVertexOut;
  out.clipPos = lineU.viewProjection * vec4<f32>(input.position, 1.0);
  out.color = input.color;
  return out;
}

@fragment
fn fs_line(input : LineVertexOut) -> @location(0) vec4<f32> {
  return input.color;
}
`;
