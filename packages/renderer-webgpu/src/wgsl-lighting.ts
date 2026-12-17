import { MAX_FORWARD_LIGHTS } from '@ure/renderer-core';

export const WGSL_LIGHTING = /* wgsl */ `
const MAX_LIGHTS=${MAX_FORWARD_LIGHTS};
struct Lights {
  scene: vec4f, // light count, cloud shadow strength, coverage, drift time
  positions: array<vec4f,MAX_LIGHTS>,
  colors: array<vec4f,MAX_LIGHTS>,
  directions: array<vec4f,MAX_LIGHTS>,
  cones: array<vec4f,MAX_LIGHTS>,
  giMin:vec4f, giScale:vec4f, grid:vec4f,
  iblParams:vec4f,
  irradianceSh:array<vec4f,9>,
}
@group(0) @binding(9) var<uniform> lights:Lights;
@group(0) @binding(10) var atlas:texture_depth_2d;
@group(0) @binding(19) var envMap:texture_cube<f32>;
@group(0) @binding(20) var envSampler:sampler;
@group(0) @binding(21) var brdfLut:texture_2d<f32>;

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

fn dynamicLights(pos:vec3f,n:vec3f,v:vec3f,base:vec3f,metal:f32,r:f32,f0:vec3f)->vec3f{
  var result=vec3f(0);
  for(var i=0;i<i32(lights.scene.x);i++){
    let pr=lights.positions[i];
    let delta=pr.xyz-pos;
    let d2=dot(delta,delta);
    if(d2>=pr.w*pr.w){continue;}
    let dist=sqrt(max(d2,0.0001));
    let l=delta/dist;
    let direction=lights.directions[i];
    var cone=1.0;
    if(direction.w > -1.5){
      cone=smoothstep(direction.w,max(lights.cones[i].x,direction.w+0.002),dot(-l,direction.xyz));
      if(cone<=0.001){continue;}
    }
    let ratio=dist/pr.w;
    let fade=saturate(1.0-ratio*ratio*ratio*ratio);
    let light=lights.colors[i];
    let radiance=light.rgb*(light.w*fade*fade*cone/(1.0+d2));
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
