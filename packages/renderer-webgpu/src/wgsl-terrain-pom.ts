/** Terrain reuses MR, AO and emission bindings for weights, albedo and normal-height. */
export const WGSL_TERRAIN_POM = /* wgsl */ `
struct Tile {
  uv:vec2f, dx:vec2f, dy:vec2f,
}
fn tile(i:u32, uv:vec2f, dx:vec2f, dy:vec2f, scale:vec2f)->Tile {
  let dual=u.detail.w>0.5;
  let qSize=select(vec2f(0.5,0.5),vec2f(0.25,0.5),dual);
  let col=select(i&1u,((i>>2u)*2u)+(i&1u),dual);
  let origin=vec2f(f32(col),f32((i>>1u)&1u))*qSize;
  let tdx=clamp(dx*scale,vec2f(-0.05),vec2f(0.05));
  let tdy=clamp(dy*scale,vec2f(-0.05),vec2f(0.05));
  let pad=clamp(max(length(tdx),length(tdy))*0.75,0.004,0.04);
  return Tile(origin+(fract(uv*scale)*(1.0-2.0*pad)+pad)*qSize,tdx*qSize,tdy*qSize);
}
fn detail(t:Tile)->vec4f{
  return textureSampleGrad(emissionMap,emissionSampler,t.uv,t.dx,t.dy);
}
fn pigment(t:Tile)->vec3f{
  return srgbToLinear(textureSampleGrad(aoMap,aoSampler,t.uv,t.dx,t.dy).rgb);
}
fn heightAtBiome(baseLayer:u32, weights:vec4f, uv:vec2f, dx:vec2f, dy:vec2f, aspect:vec2f)->f32{
  var h=0.0;
  var total=0.0;
  for(var i=0u;i<4u;i++){
    let w=weights[i];
    if(w>0.01){
      h+=detail(tile(baseLayer+i,uv,dx,dy,vec2f(u.tiles[i])*aspect)).a*w;
      total+=w;
    }
  }
  if(total>0.0001){return h/total;}
  return 1.0;
}
fn heightAt(weights:vec4f, uv:vec2f, dx:vec2f, dy:vec2f, aspect:vec2f, biomeMix:f32)->f32{
  if(biomeMix<=0.004){return heightAtBiome(0u,weights,uv,dx,dy,aspect);}
  if(biomeMix>=0.996){return heightAtBiome(4u,weights,uv,dx,dy,aspect);}
  let ha=heightAtBiome(0u,weights,uv,dx,dy,aspect);
  let hb=heightAtBiome(4u,weights,uv,dx,dy,aspect);
  return mix(ha,hb,biomeMix);
}
struct Relief{
  shift:vec2f, shadow:f32, ao:f32, height:f32, strength:f32,
}
fn traceTerrain(raw:vec4f,uv:vec2f,dx:vec2f,dy:vec2f,frame:mat3x3f,v:vec3f,mask:f32,aspect:vec2f,biomeMix:f32)->Relief{
  let refScaleVec=max(vec2f(u.tiles.b)*aspect,vec2f(1.0));
  let footprint=max(length(dx*refScaleVec),length(dy*refScaleVec));
  let scale=u.pom.x*mask*(1.0-smoothstep(0.018,0.048,footprint));
  if(scale<=0.0004){return Relief(vec2f(0),1,1,1,0);}
  let strength=saturate(scale/0.032);
  let view=v*frame;
  let steps=floor(mix(clamp(u.pom.y,6.0,24.0),max(6.0,u.pom.y*0.5),clamp(abs(view.z),0.28,1.0))+0.5);
  let dz=1.0/steps;
  let delta=(view.xy/max(view.z,0.36))*(scale/refScaleVec)*dz;
  let weights=raw*u.relief;
  // xy is the UV position, z is ray depth, w is surface depth.
  var hit=vec4f(uv,0,1.0-heightAt(weights,uv,dx,dy,aspect,biomeMix));
  var prev=hit;
  for(var i=0;i<24;i++){
    if(hit.z>=hit.w || f32(i)>=steps){break;}
    prev=hit;
    let p=hit.xy-delta;
    hit=vec4f(p,hit.z+dz,1.0-heightAt(weights,p,dx,dy,aspect,biomeMix));
  }
  if(hit.z>0.0 && hit.z>=hit.w){
    for(var j=0;j<4;j++){
      let mid=(hit.xyz+prev.xyz)*0.5;
      let samplePoint=vec4f(mid,1.0-heightAt(weights,mid.xy,dx,dy,aspect,biomeMix));
      if(mid.z>=samplePoint.w){hit=samplePoint;}else{prev=samplePoint;}
    }
    let a=hit.w-hit.z;
    hit=mix(hit,prev,saturate(a/min(a-(prev.w-prev.z),-0.00001)));
  }
  let h=saturate(1.0-hit.w);
  let ao=mix(1.0-u.pom.w*mask*strength,1.0,smoothstep(0.08,0.72,h));
  let light=normalize(u.sun.xyz)*frame;
  var occ=0.0;
  if(u.pom.z>0.001 && light.z>0.05){
    let stepUV=(light.xy/max(light.z,0.30))*(scale/refScaleVec);
    for(var i=1;i<=5;i++){
      let f=f32(i)/5.0;
      let gap=heightAt(weights,hit.xy+stepUV*f,dx,dy,aspect,biomeMix)-(h+f*0.92);
      occ=max(occ,gap*(1.2-f*0.4)*2.8);
    }
  }
  return Relief(hit.xy-uv,1.0-saturate(occ)*u.pom.z*mask*strength,ao,h,strength);
}
`;
