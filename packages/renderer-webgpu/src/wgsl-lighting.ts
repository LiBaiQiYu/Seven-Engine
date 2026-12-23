import {
  MAX_EXTRA_DIRECTIONAL_LIGHTS,
  MAX_FORWARD_LIGHTS,
  MAX_LOCAL_SHADOW_TILES,
} from '@ure/renderer-core';

export const WGSL_LIGHTING = /* wgsl */ `
const MAX_LIGHTS=${MAX_FORWARD_LIGHTS};
const MAX_EXTRA_DIRS=${MAX_EXTRA_DIRECTIONAL_LIGHTS};
const MAX_LOCAL_TILES=${MAX_LOCAL_SHADOW_TILES};
struct Lights {
  scene: vec4f, // light count, cloud shadow strength, coverage, drift time
  positions: array<vec4f,MAX_LIGHTS>,
  colors: array<vec4f,MAX_LIGHTS>,
  directions: array<vec4f,MAX_LIGHTS>,
  cones: array<vec4f,MAX_LIGHTS>,
  giMin:vec4f, giScale:vec4f, grid:vec4f,
  iblParams:vec4f,
  irradianceSh:array<vec4f,9>,
  extraDirMeta:vec4f,
  extraDirDirs:array<vec4f,MAX_EXTRA_DIRS>,
  extraDirColors:array<vec4f,MAX_EXTRA_DIRS>,
  localShadowMeta:vec4f,
  localShadowVP:array<mat4x4f,MAX_LOCAL_TILES>,
  voxelBoundsMin:vec4f,
  voxelInvExtent:vec4f,
  voxelParams:vec4f,
}
@group(0) @binding(9) var<uniform> lights:Lights;
@group(0) @binding(10) var atlas:texture_depth_2d;
@group(0) @binding(19) var envMap:texture_cube<f32>;
@group(0) @binding(20) var envSampler:sampler;
@group(0) @binding(21) var brdfLut:texture_2d<f32>;
@group(0) @binding(24) var localShadowAtlas:texture_depth_2d;
@group(0) @binding(25) var voxelOcclusionMap:texture_3d<f32>;
@group(0) @binding(26) var voxelSampler:sampler;

fn marchVoxelCone(startPos:vec3f,dir:vec3f,bMin:vec3f,invExt:vec3f,maxSteps:i32,stepLen:f32,stepScale:f32)->f32{
  var vis=1.0;
  var dist=stepLen;
  var dt=stepLen;
  for(var i=0;i<16;i++){
    if(i>=maxSteps || vis<=0.02){break;}
    let uvw=(startPos+dir*dist-bMin)*invExt;
    if(any(uvw<vec3f(0.0)) || any(uvw>vec3f(1.0))){break;}
    let occ=textureSampleLevel(voxelOcclusionMap,voxelSampler,uvw,0.0).r;
    vis*=1.0-clamp(occ*0.68,0.0,0.92);
    dt*=stepScale;
    dist+=dt;
  }
  return saturate(vis);
}

fn evaluateVoxelIblOcclusion(worldPos:vec3f,n:vec3f,rDir:vec3f)->vec2f{
  if(lights.voxelBoundsMin.w<0.5){return vec2f(1.0);}
  let bMin=lights.voxelBoundsMin.xyz;
  let invExt=lights.voxelInvExtent.xyz;
  let uvw0=(worldPos-bMin)*invExt;
  if(any(uvw0<vec3f(-0.05)) || any(uvw0>vec3f(1.05))){return vec2f(1.0);}
  let voxelSize=1.0/max(max(invExt.x,max(invExt.y,invExt.z)),1e-4);
  let maxSteps=clamp(i32(lights.voxelParams.x+0.5),1,16);
  let stepScale=max(lights.voxelParams.y,1.0);
  let bias=max(lights.voxelParams.z,0.25)*voxelSize*0.04;
  let startPos=worldPos+n*bias;
  let stepLen=max(voxelSize*0.045,0.02);
  let up=select(vec3f(1.0,0.0,0.0),vec3f(0.0,1.0,0.0),abs(n.y)<0.9);
  let t=normalize(cross(up,n));
  let b=cross(n,t);
  let v0=marchVoxelCone(startPos,n,bMin,invExt,maxSteps,stepLen,stepScale);
  let v1=marchVoxelCone(startPos,normalize(n*0.72+t*0.69),bMin,invExt,maxSteps,stepLen,stepScale);
  let v2=marchVoxelCone(startPos,normalize(n*0.72-t*0.35+b*0.6),bMin,invExt,maxSteps,stepLen,stepScale);
  let diffVis=mix(1.0,v0*0.44+v1*0.28+v2*0.28,saturate(lights.voxelInvExtent.w));
  let specRaw=marchVoxelCone(startPos,normalize(rDir),bMin,invExt,maxSteps,stepLen,stepScale);
  let specVis=mix(1.0,specRaw,saturate(lights.voxelParams.w));
  return vec2f(diffVis,specVis);
}

fn worldCloudShadow(pos:vec3f,l:vec3f)->f32{
 let strength=lights.scene.y;
 if(strength<=0.001){return 1.0;}
 let proj=pos.xz-l.xz*(pos.y/max(l.y,0.22));
 let p=proj*0.045+vec2f(0.65,0.25)*lights.scene.w*0.18;
 let noise=dissolveNoise(vec3f(p.x,0.5,p.y))*0.62+
   dissolveNoise(vec3f(p.x*2.3+4.1,1.2,p.y*2.3-2.7))*0.38;
 let edge=1.0-lights.scene.z;
 return 1.0-smoothstep(edge-0.12,edge+0.28,noise)*strength*0.62;
}

// ADR-0022. Backlighting must survive when the direct GGX lobe faces away.
fn subsurface(n:vec3f,v:vec3f,l:vec3f,radiance:vec3f,base:vec3f)->vec3f{
  if((u32(u.transition.w)&4u)==0u){return vec3f(0);}
  let wrap=saturate((dot(n,l)+0.55)/1.55);
  let bent=l+n*u.scatterShape.y;
  let back=bent*inverseSqrt(max(dot(bent,bent),1e-12));
  let transmission=pow(saturate(dot(v,-back)),max(u.scatterShape.x,1.0));
  let edge=1.0-saturate(dot(n,v));
  let rim=edge*edge*(0.28+0.72*wrap);
  let tint=mix(u.scatter.rgb,u.scatter.rgb*base*1.4,0.35);
  return tint*radiance*((transmission*1.15+wrap*0.22+rim*0.35)*u.scatter.a);
}

fn selectPointCubeFace(d:vec3f)->i32{
  let a=abs(d);
  if(a.x>=a.y && a.x>=a.z){return select(1,0,d.x>=0.0);}
  if(a.y>=a.x && a.y>=a.z){return select(3,2,d.y>=0.0);}
  return select(5,4,d.z>=0.0);
}

fn sampleLocalShadowTile(tileIdx:i32,pos:vec3f,bias:f32,ndotl:f32)->f32{
  let clip=lights.localShadowVP[tileIdx]*vec4f(pos,1.0);
  if(clip.w<=0.0001){return 1.0;}
  let proj=(clip.xyz/clip.w)*0.5+0.5;
  if(any(proj.xy<=vec2f(0.002))||any(proj.xy>=vec2f(0.998))||proj.z<=0.0||proj.z>=1.0){return 1.0;}
  let size=i32(textureDimensions(localShadowAtlas).x);
  let tile=max(size/4,1);
  let origin=vec2i(tileIdx&3,(tileIdx>>2)&3)*tile;
  let curD=proj.z-max(bias*(1.0-ndotl),bias*0.35);
  let center=vec2i(clamp(floor(proj.xy*f32(tile)),vec2f(1.0),vec2f(f32(tile-2))));
  if(lights.localShadowMeta.z<0.5){
    let yTex=tile-1-center.y;
    return select(0.0,1.0,curD<=textureLoad(localShadowAtlas,origin+vec2i(center.x,yTex),0));
  }
  var lit=0.0;
  for(var y=-1;y<=1;y++){
    for(var x=-1;x<=1;x++){
      let p=clamp(center+vec2i(x,y),vec2i(0),vec2i(tile-1));
      let yTex=tile-1-p.y;
      lit+=select(0.0,1.0,curD<=textureLoad(localShadowAtlas,origin+vec2i(p.x,yTex),0));
    }
  }
  return lit/9.0;
}

fn sampleLocalShadow(slotInfo:vec4f,pos:vec3f,lightPos:vec3f,n:vec3f,l:vec3f)->f32{
  let baseSlot=i32(slotInfo.y+0.5);
  if(baseSlot<0 || lights.localShadowMeta.x<0.5){return 1.0;}
  let tileIdx=select(baseSlot,baseSlot+selectPointCubeFace(pos-lightPos),slotInfo.w>0.5);
  if(tileIdx<0 || tileIdx>=MAX_LOCAL_TILES){return 1.0;}
  return sampleLocalShadowTile(tileIdx,pos,slotInfo.z,max(dot(n,l),0.0));
}

fn dynamicLights(pos:vec3f,n:vec3f,v:vec3f,base:vec3f,metal:f32,r:f32,f0:vec3f)->vec3f{
  var result=vec3f(0);
  for(var i=0;i<i32(lights.scene.x);i++){
    let pr=lights.positions[i];
    let delta=pr.xyz-pos;
    let d2=dot(delta,delta);
    if(d2>=pr.w*pr.w){continue;}
    let dist=sqrt(max(d2,0.0001));
    let l=delta/dist;
    let slotInfo=lights.cones[i];
    let direction=lights.directions[i];
    var cone=1.0;
    if(direction.w > -1.5){
      cone=smoothstep(direction.w,max(slotInfo.x,direction.w+0.002),dot(-l,direction.xyz));
      if(cone<=0.001){continue;}
    }
    let ratio=dist/pr.w;
    let fade=saturate(1.0-ratio*ratio*ratio*ratio);
    var atten=fade*fade*cone/(1.0+d2);
    if(slotInfo.y>=-0.5){
      atten*=sampleLocalShadow(slotInfo,pos,pr.xyz,n,l);
      if(atten<=0.0001){continue;}
    }
    let light=lights.colors[i];
    let radiance=light.rgb*(light.w*atten);
    result+=brdf(n,v,l,base,metal,r,radiance,f0)+subsurface(n,v,l,radiance,base);
  }
  for(var i=0;i<i32(lights.extraDirMeta.x+0.5);i++){
    let l=lights.extraDirDirs[i].xyz;
    let ci=lights.extraDirColors[i];
    let radiance=ci.rgb*ci.a;
    result+=brdf(n,v,l,base,metal,r,radiance,f0)+subsurface(n,v,l,radiance,base);
  }
  return result;
}

// Tile indices stay in renderer-core order. Only flip local Y for WebGPU's top-left origin.
fn sampleTile(i:i32,pos:vec3f,n:vec3f,nl:f32)->f32{
  let multi=u.shadow.x>1.0;
  let normalBias=u.shadow.z*(1.0+f32(i)*1.35);
  let clip=u.lightVP[i]*vec4f(pos+n*normalBias,1);
  let proj=clip.xyz/max(clip.w,0.0001)*0.5+0.5;
  let edge=select(0.001,0.004,multi);
  if(any(proj.xy<=vec2f(edge))||any(proj.xy>=vec2f(1.0-edge))||proj.z<=0.0||proj.z>=1.0){return 1.0;}
  let size=i32(textureDimensions(atlas).x);
  let tile=select(size,size/2,multi);
  let origin=vec2i(i%2,i/2)*tile;
  let bias=u.shadow.y*(1.0+f32(i)*0.65)*max(1.0-nl,select(0.35,0.45,multi));
  let depth=proj.z-bias;
  var uv=proj.xy*f32(tile);
  if(multi){uv=clamp(uv,vec2f(1.5),vec2f(f32(tile)-1.5));}
  let tent=multi&&u.shadow.w>0.5;
  let texel=uv-select(0.0,0.5,tent);
  let center=vec2i(floor(texel));
  let f=fract(texel);
  let wx=vec3f(1.0-f.x,1.0,f.x);
  let wy=vec3f(1.0-f.y,1.0,f.y);
  let radius=select(0,1,u.shadow.w>0.5);
  let pad=select(0,1,multi);
  var sum=0.0;
  for(var y=-radius;y<=radius;y++){
    for(var x=-radius;x<=radius;x++){
      let p=clamp(center+vec2i(x,y),vec2i(pad),vec2i(tile-1-pad));
      // Atlas rows have GL ordering, but each tile is flipped independently.
      var yTexel=tile-1-p.y;
      if(!multi && u.transition.x<0.0){yTexel+=select(-tile/2,tile/2,yTexel<tile/2);}
      let closest=textureLoad(atlas,origin+vec2i(p.x,yTexel),0);
      let weight=select(1.0,wx[x+1]*wy[y+1],tent);
      sum+=select(0.0,weight,depth<=closest);
    }
  }
  return sum/select(1.0,select(9.0,4.0,tent),radius==1);
}

fn visibility(pos:vec3f,n:vec3f,nl:f32)->f32{
  let count=i32(u.shadow.x);
  if(count==0){return 1.0;}
  if(count==1){return sampleTile(0,pos,n,nl);}
  let z=-dot(u.viewRow,vec4f(pos,1));
  var i=0;
  while(i+1<count&&z>u.splits[i]){i++;}
  let current=sampleTile(i,pos,n,nl);
  if(i+1<count&&u.transition.x>0.001){
    let start=select(0.0,u.splits[max(i-1,0)],i>0);
    let band=max((u.splits[i]-start)*u.transition.x,0.35);
    let t=saturate(1.0+(z-u.splits[i])/band);
    if(t>0.001){return mix(current,sampleTile(i+1,pos,n,nl),t);}
  }
  return current;
}
`;
