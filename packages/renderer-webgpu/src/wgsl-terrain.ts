import { WGSL_NOISE } from './wgsl-common';
import { WGSL_TERRAIN_POM } from './wgsl-terrain-pom';
export const WGSL_TERRAIN = /* wgsl */ `
${WGSL_TERRAIN_POM}
${WGSL_NOISE}

struct BiomeSample {
  albedo:vec3f, rough:f32, tn:vec2f, peakH:f32,
}
fn heightWeights(raw:vec4f,heights:vec4f)->vec4f{
  let mask=step(vec4f(0.002),raw);
  let score=mix(vec4f(-2),raw+heights,mask);
  let peak=max(max(score.x,score.y),max(score.z,score.w));
  let w=max(score-(peak-max(u.blend.x,0.02)),vec4f(0))*mask;
  let sum=dot(w,vec4f(1));
  if(sum>1e-5){return w/sum;}
  return raw;
}
fn evalBiomePlanar(baseLayer:u32,raw:vec4f,uv:vec2f,shift:vec2f,dx:vec2f,dy:vec2f,aspect:vec2f)->BiomeSample{
  var colors:array<vec3f,4>;
  var nh:array<vec4f,4>;
  var heights:vec4f;
  for(var i=0u;i<4u;i++){
    nh[i]=vec4f(0.5,0.5,0.85,0);
    if(raw[i]>0.002){
      let t=tile(baseLayer+i,uv+shift*u.relief[i],dx,dy,vec2f(u.tiles[i])*aspect);
      colors[i]=pigment(t);
      nh[i]=detail(t);
      heights[i]=nh[i].a;
    }
  }
  let w=heightWeights(raw,heights);
  var albedo=vec3f(0);
  var rough=0.0;
  var tn=vec2f(0);
  var peakH=0.0;
  for(var i=0u;i<4u;i++){
    albedo+=colors[i]*w[i];
    rough+=nh[i].b*w[i];
    tn+=(nh[i].rg*2.0-1.0)*u.normalScale[i]*w[i];
    peakH+=heights[i]*w[i];
  }
  return BiomeSample(albedo,rough,tn,peakH);
}
fn evalCliffSample(layerIdx:u32,geom:vec3f,world:vec3f,wx:vec3f,wy:vec3f)->vec4f{
  let axis=pow(abs(geom.xz),vec2f(4));
  let k=axis/max(axis.x+axis.y,0.0001);
  let tx=tile(layerIdx,world.zy,wx.zy,wy.zy,vec2f(u.blend.z));
  let tz=tile(layerIdx,world.xy,wx.xy,wy.xy,vec2f(u.blend.z));
  let a=detail(tx);
  let b=detail(tz);
  return vec4f(pigment(tx)*k.x+pigment(tz)*k.y,a.a*k.x+b.a*k.y);
}
fn evalCliffNR(layerIdx:u32,geom:vec3f,world:vec3f,wx:vec3f,wy:vec3f)->vec4f{
  let axis=pow(abs(geom.xz),vec2f(4));
  let k=axis/max(axis.x+axis.y,0.0001);
  let tx=tile(layerIdx,world.zy,wx.zy,wy.zy,vec2f(u.blend.z));
  let tz=tile(layerIdx,world.xy,wx.xy,wy.xy,vec2f(u.blend.z));
  let a=detail(tx);
  let b=detail(tz);
  let ax=(a.rg*2.0-1.0)*u.normalScale.a;
  let az=(b.rg*2.0-1.0)*u.normalScale.a;
  let rock=normalize((geom+vec3f(0,ax.yx))*k.x+(geom+vec3f(az,0))*k.y);
  return vec4f(rock,a.b*k.x+b.b*k.y);
}
fn shade_terrain(input:VertexOut,front:bool)->SurfaceOut{
  let geom=normalize(select(-input.normal,input.normal,front));
  let alphaFloor=specularAlphaFloor(geom);
  let view=u.camera.xyz-input.world;
  let v=normalize(view);
  // Match GL's upward screen derivative before building the cotangent frame.
  let dx=dpdx(input.uv);
  let dy=-dpdy(input.uv);
  let x=dpdx(input.world);
  let y=-dpdy(input.world);
  let frame=cotangentFrame(geom,x,y,dx,dy);
  // Always sample baseMap unconditionally so bindings 13 & 14 stay statically active.
  let tintTex=textureSampleGrad(baseMap,baseSampler,input.uv,dx,dy);
  let dual=u.detail.w>0.5;
  let biomeMix=select(0.0,saturate(tintTex.a),dual);
  let weights=textureSample(mrMap,mrSampler,input.uv);
  let sum=dot(weights,vec4f(1));
  let raw=select(vec4f(1,0,0,0),weights/max(sum,0.0001),sum>0.0001);
  let aspect=max(u.parallax.xy,vec2f(0.05));
  let puddleWet=puddleMask(input.world,geom.y,u.parallax.z,u.parallax.w);
  var shoreWet=0.0;
  var shoreSheen=0.0;
  if(u.detail.y>0.001&&u.detail.z>0.001){
    let sn=(latticeNoise(input.world.xz*0.65)-0.5)*0.24;
    let band=1.0-smoothstep(u.detail.x-0.14,u.detail.x+u.detail.y,input.world.y+sn*u.detail.y);
    shoreWet=saturate(band*u.detail.z);
    shoreSheen=shoreWet*smoothstep(u.detail.x-0.18,u.detail.x+0.04,input.world.y);
  }
  let effWet=max(puddleWet,shoreWet);
  let specWet=max(puddleWet,shoreSheen);
  let cliff=1.0-smoothstep(u.slope.x,u.slope.y,geom.y);
  let puddleFill=mix(1.0,0.22,smoothstep(0.35,0.85,puddleWet));
  let mask=select(0.0,saturate(dot(raw,u.relief)*(1.0-cliff)*puddleFill),any(frame[0]!=vec3f(0))||any(frame[1]!=vec3f(0)));
  let pom=traceTerrain(raw,input.uv,dx,dy,frame,v,mask,aspect,biomeMix);
  var bs:BiomeSample;
  if(biomeMix<=0.004){
    bs=evalBiomePlanar(0u,raw,input.uv,pom.shift,dx,dy,aspect);
  }else if(biomeMix>=0.996){
    bs=evalBiomePlanar(4u,raw,input.uv,pom.shift,dx,dy,aspect);
  }else{
    let ba=evalBiomePlanar(0u,raw,input.uv,pom.shift,dx,dy,aspect);
    let bb=evalBiomePlanar(4u,raw,input.uv,pom.shift,dx,dy,aspect);
    let span=max(u.blend.x,0.04);
    let bf=smoothstep(0.5-span,0.5+span,biomeMix+(bb.peakH-ba.peakH)*0.28);
    bs=BiomeSample(mix(ba.albedo,bb.albedo,bf),mix(ba.rough,bb.rough,bf),mix(ba.tn,bb.tn,bf),mix(ba.peakH,bb.peakH,bf));
  }
  var albedo=bs.albedo;
  var rough=bs.rough;
  var n=normalize(frame*vec3f(bs.tn,sqrt(max(1.0-dot(bs.tn,bs.tn),0.05))));
  if(isClipped(input.world)){discard;}
  if(cliff>0.002){
    let cLayer=u32(u.blend.y);
    var cAlb=vec3f(0);
    var cH=0.0;
    var cNR=vec4f(geom,0.85);
    if(biomeMix<=0.004){
      let ca=evalCliffSample(cLayer,geom,input.world,x,y);
      cAlb=ca.rgb;cH=ca.a;cNR=evalCliffNR(cLayer,geom,input.world,x,y);
    }else if(biomeMix>=0.996){
      let cb=evalCliffSample(cLayer+4u,geom,input.world,x,y);
      cAlb=cb.rgb;cH=cb.a;cNR=evalCliffNR(cLayer+4u,geom,input.world,x,y);
    }else{
      let ca=evalCliffSample(cLayer,geom,input.world,x,y);
      let cb=evalCliffSample(cLayer+4u,geom,input.world,x,y);
      let na=evalCliffNR(cLayer,geom,input.world,x,y);
      let nb=evalCliffNR(cLayer+4u,geom,input.world,x,y);
      let bf=smoothstep(0.34,0.66,biomeMix+(cb.a-ca.a)*0.28);
      cAlb=mix(ca.rgb,cb.rgb,bf);cH=mix(ca.a,cb.a,bf);cNR=vec4f(normalize(mix(na.xyz,nb.xyz,bf)),mix(na.w,nb.w,bf));
    }
    let f=smoothstep(0.08,0.88,cliff+(cH-0.5)*0.28*cliff);
    albedo=mix(albedo,cAlb,f);
    rough=mix(rough,cNR.w,f);
    n=normalize(mix(n,cNR.xyz,f));
  }
  if(u.slope.w>0.001){
    albedo*=mix(vec3f(1),clamp(tintTex.rgb*2.0,vec3f(0.25),vec3f(1.75)),u.slope.w);
  }
  if(u.blend.w>0.001){
    let p=input.world.xz*u.slope.z;
    let b=latticeNoise(p*2.4+vec2f(7.3,-5.1));
    let value=(latticeNoise(p)*0.65+b*0.35)*2.0-1.0;
    let tint=mix(vec3f(0.94,0.99,1.05),vec3f(1.06,1.01,0.92),b);
    albedo*=(1.0+value*u.blend.w)*mix(vec3f(1),tint,u.blend.w*1.15);
  }
  if(pom.strength>0.001){
    albedo*=mix(1.0,mix(0.88,1.05,pom.height),pom.strength);
    rough=mix(rough,mix(min(rough+0.08,1.0),max(rough-0.06,0.16),pom.height),pom.strength);
  }
  if(u.encoding.w==1.0){return SurfaceOut(vec4f(n*0.5+0.5,1),neutralSurface);}
  if(u.encoding.w==2.0){
    let z=saturate(length(view)/max(u.camera.w,1.0));
    return SurfaceOut(vec4f(vec3f(1.0-log(1.0+z*24.0)/log(25.0)),1),neutralSurface);
  }
  let metallic=saturate(u.params.x);
  rough=clamp(rough*(0.45+u.params.y*0.65),0.06,1.0);
  if(effWet>0.001){
    albedo*=mix(1.0,0.54,effWet*(1.0-metallic));
    rough=mix(rough,max(rough*0.78,0.52),shoreWet*(1.0-shoreSheen));
    rough=mix(rough,0.14,shoreSheen);
    rough=mix(rough,0.045,smoothstep(0.18,0.88,puddleWet));
    let puddleFlat=smoothstep(0.5,0.9,puddleWet);
    n=normalize(mix(n,vec3f(0.0,1.0,0.0),puddleFlat*0.85));
  }
  let color=shade(input.world,input.normal,n,v,albedo*u.base.rgb,metallic,rough,pom.ao,geom,pom.shadow,specWet,alphaFloor);
  let baseRefl=mix(0.05,0.92,metallic);
  let wetRefl=max(baseRefl,specWet*0.44);
  let reflectivity=select(saturate(wetRefl*min(u.transition.z,1.5)),0.0,u.transition.z<=0.001);
  return SurfaceOut(vec4f(min(encode(applyWorldOverlay(color+u.emission.rgb,input.world)),vec3f(65504.0)),u.base.a),packSurface(n,rough,reflectivity));
}
`;
