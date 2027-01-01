import { WGSL_PORTAL } from './wgsl-portal';
import { WGSL_OPTICAL_SURFACES } from './wgsl-optical-surfaces';
import { WGSL_DEPTH } from './wgsl-common';
export const WGSL_LENS = /* wgsl */ `
${WGSL_DEPTH}
${WGSL_OPTICAL_SURFACES}
// The lens entry reuses the MR slot for scene color and the shadow slot for scene depth.
fn sceneZ(uv:vec2f)->f32{
  let size=vec2i(textureDimensions(atlas));
  return textureLoad(atlas,clamp(vec2i(uv*vec2f(size)),vec2i(0),size-1),0);
}
fn safeUV(uv:vec2f)->vec2f{return clamp(uv,vec2f(0.002),vec2f(0.998));}
${WGSL_PORTAL}
fn shade_lens(input:VertexOut,front:bool)->SurfaceOut{
  let optics=u.tiles;
  let rim=u.relief;
  let tint=u.normalScale;
  let camera=u.blend;
  let flags=u.slope;
  if(flags.w==3.0 && flags.x>0.5){return portalSurface(input.uv,input.clip.xy/u.transition.zw);}
  let albedo=u.base.rgb*srgbToLinear(textureSample(baseMap,baseSampler,input.uv).rgb);
  let geom=normalize(select(-input.normal,input.normal,front));
  var n=geom;
  if(flags.z>0.5){
    let frame=cotangentFrame(geom,dpdx(input.world),-dpdy(input.world),dpdx(input.uv),-dpdy(input.uv));
    let mapN=textureSample(normalMap,normalSampler,input.uv).xyz*2.0-1.0;
    if(any(frame[0]!=vec3f(0))||any(frame[1]!=vec3f(0))){
      n=normalize(frame*vec3f(mapN.xy*u.transition.y,mapN.z));
    }
  }
  let water=flags.w==1.0;
  let shield=flags.w==2.0;
  let wave=u.pom;
  let edge=u.shadow;
  let width=u.splits.x;
  var ripple=vec4f(0);
  var pattern=vec2f(0);
  if(water){
    ripple=waterRipple(input.world,wave);
    n=normalize(n+ripple.xyz);
  }else if(shield){
    pattern=shieldPattern(input.world,geom,wave);
    let r=sin(input.world.y*8.0-wave.y*5.0+input.world.x*3.0);
    n=normalize(n+vec3f(r,0,-r)*(wave.z*0.09));
  }
  // Only high-transmission lenses use the zero-roughness marker for SSR.
  let screen=input.clip.xy/u.transition.zw;
  let fragLinear=linearDepth(input.clip.z,camera.xyz);
  let bgLinear=select(100000.0,linearDepth(sceneZ(screen),camera.xyz),flags.y>0.5);
  var shadedWorld=input.world;
  var effAlbedo=albedo;
  var effRough=u.params.y;
  var effMetal=0.0;
  var effTrans=optics.x;
  var effThick=optics.z;
  var effAlpha=1.0;
  var effEmissive=u.emission.rgb;
  /*__URE_EXT_LENS_FS_HOOK__*/
  let clearLens=flags.w==0.0 && effTrans>0.72;
  let data=select(vec4f(0.5,0.5,select(0.15,0.0,clearLens),0),packSurface(n,0.06,0.22),water);
  let v=normalize(u.camera.xyz-shadedWorld);
  let l=normalize(u.sun.xyz);
  let nv=saturate(dot(n,v));
  let fresnel=pow(1.0-nv,max(tint.w,1.0));
  let ambient=mix(u.ground.rgb,u.sky.rgb,n.y*0.5+0.5)*u.sky.w;
  let lit=applyWorldOverlay(effAlbedo*(ambient+u.light.rgb*(max(dot(n,l),0.0)*u.sun.w*0.45)),shadedWorld);
  let rough=effRough;
  let spec=pow(max(dot(n,normalize(v+l)),0.0),mix(128.0,12.0,clamp(rough,0.04,1.0)))*(0.25+0.85*fresnel);
  var glow=rim.rgb*(fresnel*rim.w)+u.light.rgb*(spec*u.sun.w*select(0.55,0.9,water))+effEmissive;
  if(flags.x<0.5){
    if(shield){glow+=rim.rgb*(pattern.x*(0.3+0.6*fresnel+0.5*pattern.y));}
    return SurfaceOut(vec4f(encode(lit+glow),clamp(1.0-effTrans+fresnel*0.62,0.14,0.94)*effAlpha),data);}
  let origDist=max(length(input.world-u.camera.xyz),1e-4);
  let hitDist=length(shadedWorld-u.camera.xyz);
  let fragHitLinear=fragLinear*(hitDist/origDist);
  var gap=1.5;
  if(flags.y>0.5){gap=max(bgLinear-fragHitLinear,0.0);}
  let normalView=normalize((u.lightVP[0]*vec4f(n,0)).xyz);
  var offset=normalView.xy*vec2f(-1,1)*(0.052*max(optics.y-1.0,0.0)*effThick)*(0.55+0.95*fresnel);
  if(water){
    let delta=(u.lightVP[0]*vec4f(ripple.xyz,0)).xy;
    offset=delta*vec2f(-1,1)*(0.19*max(optics.y-1.0,0.0)*effThick)*smoothstep(0.02,0.42,gap);
  }
  var uv=safeUV(screen+offset);
  if(flags.y>0.5 && linearDepth(sceneZ(uv),camera.xyz)<fragHitLinear-0.02){uv=screen;offset=vec2f(0);}
  let thick=clamp(effThick*(0.45+0.55*(1.0-nv))*smoothstep(0.02,0.9,gap),0.0,2.0);
  let lod=saturate(rough*rough*1.45+rough*0.25*thick)*camera.w;
  var bg=textureSampleLevel(mrMap,mrSampler,uv,lod).rgb;
  if(optics.w>0.001){
    let d=offset*(optics.w*0.45);
    var red=safeUV(uv+d);
    var blue=safeUV(uv-d);
    if(flags.y>0.5){
      if(linearDepth(sceneZ(red),camera.xyz)<fragHitLinear-0.02){red=uv;}
      if(linearDepth(sceneZ(blue),camera.xyz)<fragHitLinear-0.02){blue=uv;}
    }
    bg.r=textureSampleLevel(mrMap,mrSampler,red,lod).r;
    bg.b=textureSampleLevel(mrMap,mrSampler,blue,lod).b;
  }
  bg*=tint.rgb;
  if(water){
    let beer=select(1.0,exp(-gap*wave.w),wave.w>0.001);
    bg=mix(applyWorldOverlay(effAlbedo*0.48,shadedWorld),bg,clamp(beer,0.16,1.0));
    let shallow=smoothstep(0.03,0.25,gap)*clamp(beer,0.15,1.0);
    bg+=applyWorldOverlay(u.light.rgb*(ripple.w*0.18*shallow),shadedWorld);
    if(width>0.001 && edge.w>0.001){
      let band=1.0-smoothstep(0.0,width,gap);
      let noise=0.65+0.35*sin(shadedWorld.x*5.2+shadedWorld.z*5.2-wave.y*3.4);
      glow+=applyWorldOverlay(edge.rgb*(band*band*noise*edge.w),shadedWorld);
    }
    glow+=applyWorldOverlay(u.sky.rgb*(fresnel*0.42),shadedWorld);
  }else if(shield){
    var seam=0.0;
    if(width>0.001){seam=pow(saturate(1.0-gap/width),2.1);}
    let hex=pattern.x*(0.28+0.85*fresnel+0.85*pattern.y+1.25*seam);
    glow+=rim.rgb*(hex*0.72+pattern.y*0.16)+edge.rgb*(seam*edge.w);
  }
  var finalRgb=mix(lit,bg,saturate(effTrans*(1.0-fresnel*0.25)))+glow;
  if(effAlpha<0.999){
    let rawBg=textureSampleLevel(mrMap,mrSampler,screen,0.0).rgb;
    finalRgb=mix(rawBg,finalRgb,effAlpha);
  }
  return SurfaceOut(vec4f(encode(finalRgb),1),data);
}
`;
