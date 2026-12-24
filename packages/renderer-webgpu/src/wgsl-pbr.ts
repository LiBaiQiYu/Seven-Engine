import { WGSL_GRASS } from './wgsl-grass';
import { WGSL_DISSOLVE } from './wgsl-dissolve';
import { WGSL_PARALLAX } from './wgsl-parallax';
import { WGSL_STYLIZED } from './wgsl-stylized';
import { WGSL_PROBES } from './wgsl-probes';
import { WGSL_WETNESS } from './wgsl-wetness';
import { WGSL_SURFACE, surfaceEntries } from './wgsl-surface';
import { OVERLAY_FIELDS, wgslOverlay } from './world-overlay';
import { WGSL_DISTORTION } from './wgsl-distortion';
import { WGSL_LENS } from './wgsl-lens';
import { WGSL_ENCODING, WGSL_FRAME, WGSL_PBR_HELPERS } from './wgsl-common';
import { WGSL_TERRAIN } from './wgsl-terrain';
import { WGSL_VERTEX_STREAMS } from './wgsl-vertex';
import { WGSL_LIGHTING } from './wgsl-lighting';
import { WGSL_CLIPPING } from './wgsl-clipping';
import { WGSL_FEATHER } from './wgsl-feather';
/** Direct GGX and analytic environment lighting matching ADR-0006. */
export const WGSL_PBR_SHADER = /* wgsl */ `
${WGSL_VERTEX_STREAMS}
struct Uniforms {
  vp: mat4x4f,
  model: mat4x4f,
  normal: mat3x3f,
  camera: vec4f,
  sun: vec4f,
  light: vec4f,
  sky: vec4f,
  ground: vec4f,
  base: vec4f,
  params: vec4f,
  emission: vec4f,
  encoding: vec4f,
  lightVP:array<mat4x4f,4>,
  shadow:vec4f,
  splits:vec4f,
  viewRow:vec4f,
  transition:vec4f,
  uvTransform:vec4f,
  tiles:vec4f, relief:vec4f, normalScale:vec4f,
  blend:vec4f, slope:vec4f, pom:vec4f,
  ${OVERLAY_FIELDS}
  parallax:vec4f, detail:vec4f,
  scatter:vec4f, scatterShape:vec4f,
  edgeColor:vec4f, dissolve:vec4f,
  hologram:vec4f, scanParams:vec4f,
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
}
@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(1) var baseMap: texture_2d<f32>;
@group(0) @binding(2) var baseSampler: sampler;
@group(0) @binding(3) var mrMap: texture_2d<f32>;
@group(0) @binding(4) var mrSampler: sampler;
@group(0) @binding(5) var aoMap: texture_2d<f32>;
@group(0) @binding(6) var aoSampler: sampler;
@group(0) @binding(7) var emissionMap: texture_2d<f32>;
@group(0) @binding(8) var emissionSampler: sampler;
@group(0) @binding(22) var alphaMap: texture_2d<f32>;
@group(0) @binding(23) var alphaSampler: sampler;

struct VertexOut {
  @builtin(position) clip: vec4f,
  @location(0) world: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
  @location(3) tint:vec4f,
  @location(4) localY:f32,
  @location(5) emissive:vec4f,
  @location(6) tangent:vec4f,
  @location(7) uv1:vec2f,
}
override hasVertexColor:f32=0.0;
override hasVertexTangent:f32=0.0;
override hasVertexUv1:f32=0.0;
fn transformTangent(m:mat3x3f,t:vec4f)->vec4f{
  if(hasVertexTangent<=0.5){return vec4f(0);}
  let raw=m*t.xyz;
  let lenSq=dot(raw,raw);
  let hand=select(1.0,-1.0,dot(m[0],cross(m[1],m[2]))<0.0);
  return vec4f(select(vec3f(0),normalize(raw),lenSq>1e-8),t.w*hand);
}

struct ExtVert{pos:vec3f,normal:vec3f}
/*__URE_EXT_VS_HEADER__*/
fn applyExtVertex(localPos:vec3f,localNormal:vec3f,worldPos:vec3f,uv:vec2f,model:mat4x4f)->ExtVert{
  var extOut=ExtVert(worldPos,localNormal);
  /*__URE_EXT_VS_HOOK__*/
  return extOut;
}
@vertex fn vs_main(@location(0) position:vec3f,@location(1) normal:vec3f,@location(2) uv:vec2f)->VertexOut {
  let uvt=uv*u.uvTransform.xy+u.uvTransform.zw;
  let ev=applyExtVertex(position,normal,foliageWorld(u.model,vec4f(position,1),u.wind).xyz,uvt,u.model);
  return VertexOut(u.vp*vec4f(ev.pos,1),ev.pos,normalize(u.normal*ev.normal),uvt,vec4f(1),position.y,vec4f(0),vec4f(0),uv);
}
@vertex fn vs_main_ext(@location(0) position:vec3f,@location(1) normal:vec3f,@location(2) uv:vec2f,@location(3) tangent:vec4f,@location(4) color:vec4f,@location(12) uv1:vec2f)->VertexOut {
  let uvt=uv*u.uvTransform.xy+u.uvTransform.zw;
  let ev=applyExtVertex(position,normal,foliageWorld(u.model,vec4f(position,1),u.wind).xyz,uvt,u.model);
  let m=mat3x3f(u.model[0].xyz,u.model[1].xyz,u.model[2].xyz);
  return VertexOut(u.vp*vec4f(ev.pos,1),ev.pos,normalize(u.normal*ev.normal),uvt,select(vec4f(1),color,hasVertexColor>0.5),position.y,vec4f(0),transformTangent(m,tangent),select(uv,uv1,hasVertexUv1>0.5));
}
@vertex fn vs_skinned(@location(0) position:vec3f,@location(1) normal:vec3f,@location(2) uv:vec2f,s:Skin)->VertexOut{
  let skin=skinMatrix(s);
  let local=skin*vec4f(position,1);
  let uvt=uv*u.uvTransform.xy+u.uvTransform.zw;
  let ev=applyExtVertex(local.xyz,(skin*vec4f(normal,0)).xyz,foliageWorld(u.model,local,u.wind).xyz,uvt,u.model);
  return VertexOut(u.vp*vec4f(ev.pos,1),ev.pos,normalize(u.normal*ev.normal),uvt,vec4f(1),local.y,vec4f(0),vec4f(0),uv);
}
@vertex fn vs_skinned_ext(@location(0) position:vec3f,@location(1) normal:vec3f,@location(2) uv:vec2f,@location(3) tangent:vec4f,@location(4) color:vec4f,@location(12) uv1:vec2f,s:Skin)->VertexOut{
  let skin=skinMatrix(s);
  let local=skin*vec4f(position,1);
  let uvt=uv*u.uvTransform.xy+u.uvTransform.zw;
  let ev=applyExtVertex(local.xyz,(skin*vec4f(normal,0)).xyz,foliageWorld(u.model,local,u.wind).xyz,uvt,u.model);
  let m=mat3x3f(u.model[0].xyz,u.model[1].xyz,u.model[2].xyz)*mat3x3f(skin[0].xyz,skin[1].xyz,skin[2].xyz);
  return VertexOut(u.vp*vec4f(ev.pos,1),ev.pos,normalize(u.normal*ev.normal),uvt,select(vec4f(1),color,hasVertexColor>0.5),local.y,vec4f(0),transformTangent(m,tangent),select(uv,uv1,hasVertexUv1>0.5));
}
// G007: exact inverse-transpose 3x3 normal matrix with identity fallback for singular matrices.
fn normalMatrixFromMat3(m:mat3x3f)->mat3x3f{
  let c0=cross(m[1],m[2]);
  let c1=cross(m[2],m[0]);
  let c2=cross(m[0],m[1]);
  let det=dot(m[0],c0);
  if(abs(det)<=1e-12){return mat3x3f(vec3f(1,0,0),vec3f(0,1,0),vec3f(0,0,1));}
  let inv=1.0/det;
  return mat3x3f(c0*inv,c1*inv,c2*inv);
}
fn buildInstancedOut(position:vec3f,inNormal:vec3f,uv:vec2f,i:Instance,emissive:vec4f)->VertexOut{
  let modM=instanceModel(i);
  let uvt=uv*u.uvTransform.xy+u.uvTransform.zw;
  let ev=applyExtVertex(position,inNormal,foliageWorld(modM,vec4f(position,1),u.wind).xyz,uvt,modM);
  let m=mat3x3f(i.a.xyz,i.b.xyz,i.c.xyz); let normal=ev.normal;
  let n=normalize(normalMatrixFromMat3(m)*normal);
  return VertexOut(u.vp*vec4f(ev.pos,1),ev.pos,n,uvt,i.tint,position.y,emissive,vec4f(0),uv);
}
@vertex fn vs_instanced(@location(0) position:vec3f,@location(1) normal:vec3f,@location(2) uv:vec2f,i:Instance)->VertexOut{
  return buildInstancedOut(position,normal,uv,i,vec4f(0));
}
@vertex fn vs_instanced_emissive(@location(0) position:vec3f,@location(1) normal:vec3f,@location(2) uv:vec2f,i:Instance,em:InstanceEmissive)->VertexOut{
  return buildInstancedOut(position,normal,uv,i,em.emissive);
}
@vertex fn vs_instanced_vat(@location(0) position:vec3f,@location(1) normal:vec3f,@location(2) uv:vec2f,i:Instance,s:Skin,a:InstanceAnim)->VertexOut{
  let sk=vatSkinMatrix(s,a.anim);
  return buildInstancedOut((sk*vec4f(position,1)).xyz,(sk*vec4f(normal,0)).xyz,uv,i,vec4f(0));
}
@vertex fn vs_instanced_ext(@location(0) position:vec3f,@location(1) normal:vec3f,@location(2) uv:vec2f,@location(3) tangent:vec4f,@location(4) color:vec4f,@location(12) uv1:vec2f,i:Instance)->VertexOut{
  var o=buildInstancedOut(position,normal,uv,i,vec4f(0));
  let m=mat3x3f(i.a.xyz,i.b.xyz,i.c.xyz);
  o.tint=select(o.tint,o.tint*color,hasVertexColor>0.5);
  o.tangent=transformTangent(m,tangent);
  o.uv1=select(uv,uv1,hasVertexUv1>0.5);
  return o;
}
@vertex fn vs_instanced_emissive_ext(@location(0) position:vec3f,@location(1) normal:vec3f,@location(2) uv:vec2f,@location(3) tangent:vec4f,@location(4) color:vec4f,@location(12) uv1:vec2f,i:Instance,em:InstanceEmissive)->VertexOut{
  var o=buildInstancedOut(position,normal,uv,i,em.emissive);
  let m=mat3x3f(i.a.xyz,i.b.xyz,i.c.xyz);
  o.tint=select(o.tint,o.tint*color,hasVertexColor>0.5);
  o.tangent=transformTangent(m,tangent);
  o.uv1=select(uv,uv1,hasVertexUv1>0.5);
  return o;
}

// G003: Heitz 2014 / glTF 2.0 height-correlated Smith GGX visibility V = G2 / (4*nv*nl).
fn visibilitySmithGGX(nv:f32,nl:f32,r:f32)->f32{
  let a=r*r;
  let a2=a*a;
  let ggxV=nl*sqrt(nv*nv+a2*(1.0-nv)*(1.0+nv));
  let ggxL=nv*sqrt(nl*nl+a2*(1.0-nl)*(1.0+nl));
  return 0.5/max(ggxV+ggxL,1e-7);
}

${WGSL_WETNESS}
${WGSL_LIGHTING}
${WGSL_PROBES}
${WGSL_PBR_HELPERS}
// G001: r >= 0.04. Keep the two non-negative terms separate near x=1.
fn distributionGGX(nh:f32,r:f32)->f32{
  let a=r*r;
  let a2=a*a;
  let x=clamp(nh,0.0,1.0);
  let denom=(1.0-x)*(1.0+x)+a2*x*x;
  return a2/(3.14159265*denom*denom);
}
// G002: exact polynomial Schlick Fresnel (avoids transcendental pow at cosTheta=1).
fn fresnelSchlick(cosTheta:f32,f0:vec3f)->vec3f{
  let t=saturate(1.0-cosTheta);
  let t2=t*t;
  return f0+(1.0-f0)*(t2*t2*t);
}
fn fresnelSchlickRoughness(cosTheta:f32,f0:vec3f,r:f32)->vec3f{
  let t=saturate(1.0-cosTheta);
  let t2=t*t;
  return f0+(max(vec3f(1.0-r),f0)-f0)*(t2*t2*t);
}
fn brdf(n:vec3f,v:vec3f,l:vec3f,base:vec3f,metal:f32,r:f32,radiance:vec3f,f0:vec3f)->vec3f{
  let nv=max(dot(n,v),0.001);
  let nl=max(dot(n,l),0.0);
  var direct=vec3f(0);
  if(nl>0.0){
    let h=normalize(v+l);
    let nh=max(dot(n,h),0.0);
    let d=distributionGGX(nh,r);
    let vis=visibilitySmithGGX(nv,nl,r);
    let hv=max(dot(h,v),0.0);
    let f=fresnelSchlick(hv,f0);
    let fDiel=fresnelSchlick(hv,vec3f(0.04)).r;
    let spec=(d*vis)*f;
    let diffuse=(1.0-fDiel)*(1.0-metal)*base/3.14159265;
    direct=(diffuse+spec)*radiance*nl;
  }
  return direct;
}

fn shade(pos:vec3f,interpolated:vec3f,n:vec3f,v:vec3f,base:vec3f,metal:f32,r:f32,ao:f32,geom:vec3f,microShadow:f32,wet:f32,alphaFloor:f32)->vec3f{
  let l=normalize(u.sun.xyz);
  let nv=max(dot(n,v),0.001);
  let f0=mix(vec3f(mix(0.04,0.075,wet)),base,metal);
  let sun=u.light.rgb*u.sun.w*microShadow*worldCloudShadow(pos,l)*visibility(pos,select(geom,interpolated,u.shadow.x==1.0),max(dot(geom,l),0.0));
  let directRough=filterDirectRoughness(r, alphaFloor);
  let direct=brdf(n,v,l,base,metal,directRough,sun,f0)+subsurface(n,v,l,sun,base)+dynamicLights(pos,n,v,base,metal,directRough,f0);
  var indirect=vec3f(0.0);
  var specular=vec3f(0.0);
  if(lights.iblParams.x>0.5){
    let nRot=rotateEnvY(n,lights.iblParams.z);
    let rRot=rotateEnvY(specularDominantDir(n,reflect(-v,n),r),lights.iblParams.z);
    let brdfUv=vec2f(clamp(nv,0.001,0.999),clamp(r,0.001,0.999));
    let brdfSample=textureSampleLevel(brdfLut,envSampler,brdfUv,0.0).rg;
    let fss=f0*brdfSample.x+brdfSample.y;
    let ess=brdfSample.x+brdfSample.y;
    let ems=max(1.0-ess,0.0);
    let favg=f0+(vec3f(1.0)-f0)/21.0;
    let fms=(fss*favg)/max(vec3f(1.0)-favg*ems,vec3f(1e-4));
    let fmsEms=select(vec3f(0.0),fms*ems,lights.iblParams.w>0.5);
    let prefiltered=textureSampleLevel(envMap,envSampler,rRot,r*lights.iblParams.y).rgb;
    let hasSh=lights.irradianceSh[0].w>0.5;
    let envIrr=select(mix(u.ground.rgb,u.sky.rgb,n.y*0.5+0.5),evalEnvIrradianceSh(nRot),hasSh);
    let multiIrr=select(prefiltered,envIrr,hasSh);
    specular=(prefiltered*fss+multiIrr*fmsEms)*u.ground.w;
    let ks=clamp(fss+fmsEms,vec3f(0.0),vec3f(1.0));
    indirect=(vec3f(1.0)-ks)*(1.0-metal)*base*(envIrr*u.sky.w);
  }else{
    let fresnel=fresnelSchlickRoughness(nv,f0,r);
    var irradiance=mix(u.ground.rgb,u.sky.rgb,n.y*0.5+0.5)*u.sky.w;
    var specScale=u.ground.w;
    if(lights.grid.w>0.5){
      let gi=probeGi(pos,n);
      irradiance=gi.rgb;
      specScale*=gi.a;
    }
    let fDiel=fresnelSchlickRoughness(nv,vec3f(0.04),r).r;
    indirect=(1.0-fDiel)*(1.0-metal)*base*irradiance;
    let reflected=reflect(-v,n);
    let hemi=smoothstep(-0.35-r*0.45,0.45+r*0.45,reflected.y);
    let glow=mix(u.ground.rgb,u.sky.rgb,0.65)*1.15;
    let band=exp(-abs(reflected.y)*(5.5-r*3.5));
    let env=mix(mix(u.ground.rgb*0.75,u.sky.rgb*1.2,hemi),glow,band*(1.0-r*0.65)*0.45);
    let glint=pow(max(dot(reflected,l),0.0),mix(96.0,4.0,r*r))*(1.0-r*0.85)*0.65;
    specular=fresnel*(env+u.light.rgb*glint)*specScale*mix(1.0,0.32,r*r);
  }
  let voxVis=evaluateVoxelIblOcclusion(pos,n,reflect(-v,n));
  var result=direct+(indirect*voxVis.x+specular*voxVis.y)*ao;
  if((u32(u.transition.w)&1u)!=0u){result+=styleLight(n,v,l,sun,ao,alphaFloor);}
  return result;
}

${WGSL_SURFACE}
${WGSL_GRASS}
${surfaceEntries('grass', 'BladeOut')}
${surfaceEntries('main')}
${surfaceEntries('normal')}
${surfaceEntries('terrain')}
${surfaceEntries('lens')}
${WGSL_ENCODING}
${wgslOverlay('u.light.w')}
${WGSL_FRAME}
@group(0) @binding(11) var normalMap:texture_2d<f32>;
@group(0) @binding(12) var normalSampler:sampler;

${WGSL_DISSOLVE}
${WGSL_STYLIZED}
${WGSL_PARALLAX}${WGSL_CLIPPING}
fn shadeBasic(input:VertexOut,n:vec3f)->SurfaceOut{
  var base=u.base*linearBase(textureSample(baseMap,baseSampler,input.uv));
  if((u32(u.transition.w)&128u)!=0u){base.a*=textureSample(alphaMap,alphaSampler,input.uv).g;}
  if((u32(u.transition.w)&256u)!=0u){base.a*=input.tint.a;}
  if(base.a<u.params.w||isClipped(input.world)){discard;}
  let l=normalize(u.sun.xyz);
  let v=normalize(u.camera.xyz-input.world);
  let nl=max(dot(n,l),0.0);
  let ambient=mix(u.ground.rgb,u.sky.rgb,n.y*0.5+0.5)*u.sky.w*base.rgb;
  let shadow=visibility(input.world,input.normal,nl);
  let h=normalize(l+v);
  let spec=select(0.0,pow(max(dot(n,h),0.0),max(u.params.y,1.0))*u.params.x,nl>0.0);
  let direct=(base.rgb*nl+vec3f(spec))*u.light.rgb*(u.sun.w*shadow);
  let rgb=applyWorldOverlay(ambient+direct+u.emission.rgb,input.world);
  return SurfaceOut(vec4f(encode(rgb),base.a),packSurface(n,0.65,0.06));
}
fn shade_main(input:VertexOut,front:bool)->SurfaceOut{
  let n=normalize(select(-input.normal,input.normal,front));
  if(u.emission.w==3.0){
    if(isClipped(input.world)){discard;}
    let s=visibility(input.world,input.normal,max(dot(n,normalize(u.sun.xyz)),0.0));
    return SurfaceOut(vec4f(u.base.rgb,(1.0-s)*u.base.a),neutralSurface);
  }
  if(u.emission.w==2.0){return shadeBasic(input,n);}
  let hit=meshHit(input,n);
  return surface(input,n,hit.normal,hit);
}
fn shade_normal(input:VertexOut,front:bool)->SurfaceOut{
  let geom=normalize(select(-input.normal,input.normal,front));
  let hit=meshHit(input,geom);
  if(u.tiles.z>0.001){
    return surface(input,geom,projectedNormal(input.world*u.tiles.z,geom),hit);
  }
  // Only the sample position moves with parallax. Derivatives follow the continuous mesh UV.
  let dx=dpdx(input.uv);
  let dy=dpdy(input.uv);
  let dpx=dpdx(input.world);
  let dpy=-dpdy(input.world);
  var frame=cotangentFrame(hit.normal,dpx,dpy,dx,-dy);
  if(dot(input.tangent.xyz,input.tangent.xyz)>0.25){
    let ortho=input.tangent.xyz-hit.normal*dot(hit.normal,input.tangent.xyz);
    if(dot(ortho,ortho)>1e-8){
      let t=normalize(ortho);
      let b=cross(hit.normal,t)*select(-1.0,1.0,input.tangent.w>=0.0);
      frame=mat3x3f(t,b,hit.normal);
    }
  }
  let mapN=textureSampleGrad(normalMap,normalSampler,hit.uv,dx,dy).xyz*2.0-1.0;
  var n=hit.normal;
  if(any(frame[0]!=vec3f(0)) || any(frame[1]!=vec3f(0))){
    n=normalize(frame*vec3f(mapN.xy*u.transition.y,mapN.z));
  }
  return surface(input,geom,n,hit);
}
/*__URE_EXT_FS_HEADER__*/
fn surface(input:VertexOut,geom:vec3f,n:vec3f,hit:MeshHit)->SurfaceOut{
  let alphaFloor=specularAlphaFloor(geom);
  var tex:vec4f;
  var mr:vec4f;
  var occ:f32;
  if(u.tiles.z>0.001){
    let w=projectionWeights(geom);
    let p=input.world*u.tiles.z;
    tex=projectedBase(p,w);
    mr=projectedData(mrMap,mrSampler,p,w);
    occ=projectedData(aoMap,aoSampler,p,w).r;
  }else{
    tex=linearBase(textureSample(baseMap,baseSampler,hit.uv));
    mr=textureSample(mrMap,mrSampler,hit.uv);
    occ=textureSample(aoMap,aoSampler,hit.uv).r;
  }
  let ao=hit.ao*mix(1.0,occ,u.params.z);
  let emSample=textureSample(emissionMap,emissionSampler,hit.uv).rgb;
  if(isClipped(input.world)){discard;}
  let emLin=select(srgbToLinear(emSample),emSample,(u32(u.transition.w)&64u)!=0u);
  var emissive=u.emission.rgb*emLin+input.emissive.rgb*input.emissive.a;
  if((u32(u.transition.w)&8u)!=0u){
    let distanceToEdge=dissolveDistance(input.world,u.dissolve.xy);
    if(distanceToEdge<0.0){discard;}
    let edge=1.0-smoothstep(0.0,max(u.dissolve.z,0.005),distanceToEdge);
    emissive+=u.edgeColor.rgb*(u.edgeColor.a*edge*edge);
  }
  let mapAlpha=select(1.0,textureSample(alphaMap,alphaSampler,hit.uv).g,(u32(u.transition.w)&128u)!=0u);
  let optVertAlpha=select(1.0,input.tint.a,(u32(u.transition.w)&256u)!=0u);
  if(u.emission.w>0.5){
    // Unlit parity with the WebGL2 core shader: base colour * base map + emissive only.
    // Vertex tint (COLOR_0) and gradients belong to the lit PBR path unless useVertexAlpha is set.
    var unlitAlpha=u.base.a*tex.a*mapAlpha*optVertAlpha;
    if(unlitAlpha<u.params.w){discard;}
    var unlitAlbedo=u.base.rgb*tex.rgb;
    var unlitEmissive=emissive;
    /*__URE_EXT_UNLIT_FS_HOOK__*/
    return SurfaceOut(vec4f(encode(unlitAlbedo+unlitEmissive),unlitAlpha),neutralSurface);
  }
  var alpha=u.base.a*tex.a*input.tint.a*mapAlpha;
  if(alpha<u.params.w){discard;}
  var albedo=u.base.rgb*input.tint.rgb*tex.rgb;
  if(u.tiles.w>0.001){albedo*=gradientTint(input.localY);}
  let view=u.camera.xyz-input.world;
  if(u.encoding.w==1.0){return SurfaceOut(vec4f(n*0.5+0.5,alpha),neutralSurface);}
  if(u.encoding.w==2.0){
    let z=saturate(length(view)/max(u.camera.w,1.0));
    return SurfaceOut(vec4f(vec3f(1.0-log(1.0+z*24.0)/log(25.0)),alpha),neutralSurface);
  }
  let wet=hit.wet;
  var metal=saturate(mr.b*u.params.x);
  var rough=mr.g*u.params.y;
  if((u32(u.transition.w)&2u)!=0u){
    rough=mix(min(rough+0.14,1.0),max(rough-0.1,0.08),hit.height);
    albedo*=mix(0.84,1.06,hit.height);
  }
  rough=clamp(rough,0.04,1.0);
  var shadedNormal=n;
  var base=albedo;
  if(wet>0.001){
    base*=mix(1.0,0.54,wet*(1.0-metal));
    rough=mix(rough,0.042,smoothstep(0.18,0.88,wet));
    shadedNormal=normalize(mix(n,vec3f(0,1,0),smoothstep(0.5,0.9,wet)*0.85));
  }
  /*__URE_EXT_FS_HOOK__*/
  let color=shade(input.world,input.normal,shadedNormal,normalize(view),base,metal,rough,ao,geom,hit.shadow,wet,alphaFloor);
  let reflectivity=max(mix(0.06,0.96,metal),wet*0.42);
  let mask=select(saturate(reflectivity*min(u.transition.z,1.5)),0.0,
    u.transition.z<=0.001||dot(emissive,vec3f(0.3,0.59,0.11))>0.65);
  var rgb=applyWorldOverlay(color+emissive,input.world);
  var outAlpha=alpha;
  if((u32(u.transition.w)&16u)!=0u){
    let phase=u.scanParams.y;
    let rim=pow(1.0-saturate(dot(shadedNormal,normalize(view))),2.2);
    let scan=0.5+0.5*sin(input.world.y*u.scanParams.x-phase*7.5);
    let band=0.72+0.28*sin(input.world.y*4.2+phase*2.2);
    let flicker=0.92+0.08*sin(phase*29.0);
    let projection=u.hologram.rgb*((0.38+2.15*rim+0.58*pow(scan,3.0))*band*flicker);
    rgb=mix(rgb,projection,u.hologram.a);
    outAlpha=mix(alpha,clamp(0.24+rim*0.68+scan*0.16,0.18,0.96),u.hologram.a);
  }
  return SurfaceOut(vec4f(min(encode(rgb),vec3f(65504.0)),outAlpha),
    packSurface(shadedNormal,rough,mask));
}
${WGSL_TERRAIN}
${WGSL_LENS}
${WGSL_DISTORTION}
${WGSL_FEATHER}
`;
