import { MAX_FORWARD_LIGHTS } from '@ure/renderer-core';

/**
 * Water-pass directional/CSM shadow sampling and forward dynamic point/spot lights (ADR-0134).
 * Declares a prefix of `ForwardLights`'s uniform buffer so water shares the exact same GPU buffer.
 */
export const WGSL_WATER_LIGHTING = /* wgsl */ `
const WATER_MAX_LIGHTS=${MAX_FORWARD_LIGHTS};
struct WaterLights {
  scene: vec4f,
  positions: array<vec4f,WATER_MAX_LIGHTS>,
  colors: array<vec4f,WATER_MAX_LIGHTS>,
  directions: array<vec4f,WATER_MAX_LIGHTS>,
  cones: array<vec4f,WATER_MAX_LIGHTS>,
}
@group(0) @binding(9) var<uniform> lights: WaterLights;
@group(0) @binding(10) var shadowAtlas: texture_depth_2d;

fn waterSampleShadowTile(i:i32,pos:vec3f,n:vec3f,nl:f32)->f32{
  let multi=u.shadow.x>1.0;
  let normalBias=u.shadow.z*(1.0+f32(i)*1.35);
  let clip=u.lightVP[i]*vec4f(pos+n*normalBias,1);
  let proj=clip.xyz/max(clip.w,0.0001)*0.5+0.5;
  let edge=select(0.001,0.004,multi);
  if(any(proj.xy<=vec2f(edge))||any(proj.xy>=vec2f(1.0-edge))||proj.z<=0.0||proj.z>=1.0){return 1.0;}
  let size=i32(textureDimensions(shadowAtlas).x);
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
      let yTexel=tile-1-p.y;
      let closest=textureLoad(shadowAtlas,origin+vec2i(p.x,yTexel),0);
      let weight=select(1.0,wx[x+1]*wy[y+1],tent);
      sum+=select(0.0,weight,depth<=closest);
    }
  }
  return sum/select(1.0,select(9.0,4.0,tent),radius==1);
}

fn waterShadowVisibility(pos:vec3f,n:vec3f,nl:f32)->f32{
  let count=i32(u.shadow.x);
  if(count<=0){return 1.0;}
  if(count==1){return waterSampleShadowTile(0,pos,n,nl);}
  let z=-dot(u.viewRow,vec4f(pos,1));
  var i=0;
  while(i+1<count&&z>u.splits[i]){i++;}
  let current=waterSampleShadowTile(i,pos,n,nl);
  if(i+1<count&&u.riverA.x>0.001){
    let start=select(0.0,u.splits[max(i-1,0)],i>0);
    let band=max((u.splits[i]-start)*u.riverA.x,0.35);
    let t=saturate(1.0+(z-u.splits[i])/band);
    if(t>0.001){return mix(current,waterSampleShadowTile(i+1,pos,n,nl),t);}
  }
  return current;
}

struct WaterDynamicLightResult{
  total:vec3f,
  specular:vec3f,
}
fn evaluateWaterDynamicLights(pos:vec3f,N:vec3f,V:vec3f,specRough:f32,f0:f32,shallowRgb:vec3f,fresnel:f32,time:f32,scatterScale:f32)->WaterDynamicLightResult{
  var acc=vec3f(0.0);
  var specAcc=vec3f(0.0);
  let count=i32(lights.scene.x);
  for(var i=0;i<WATER_MAX_LIGHTS;i++){
    if(i>=count){break;}
    let pr=lights.positions[i];
    let delta=pr.xyz-pos;
    let d2=dot(delta,delta);
    let r=max(pr.w,0.001);
    if(d2>=r*r){continue;}
    let dist=sqrt(max(d2,0.0001));
    let l=delta/dist;
    let dir=lights.directions[i];
    var cone=1.0;
    if(dir.w>-1.5){
      cone=smoothstep(dir.w,max(lights.cones[i].x,dir.w+0.002),dot(-l,dir.xyz));
      if(cone<=0.001){continue;}
    }
    let ratio=dist/r;
    let fade=saturate(1.0-ratio*ratio*ratio*ratio);
    let atten=fade*fade*cone/(1.0+d2);
    let ci=lights.colors[i];
    let rad=ci.rgb*(ci.w*atten);
    // Physical dielectric specular: GGX weighted by Schlick Fresnel F(V·H), no ad-hoc reflectance lift.
    // Raise the minimum lobe roughness so lamp reflections stay broad & liquid instead of foil-fine.
    let glint=evaluateWaterSpecularFresnelGGX(N,V,l,clamp(specRough*1.8,0.16,0.28),f0)*0.85;
    let broad=evaluateWaterSpecularFresnelGGX(N,V,l,clamp(specRough*3.8,0.16,0.42),f0)*0.24;
    let spec=rad*(glint+broad);
    specAcc+=spec;
    // Underwater scatter / halo: weight by horizontal footprint and soft vertical falloff so
    // near-water lights (e.g. runes) scatter strongly while elevated torches stay crisp & clear.
    let horizDist=length(pr.xz-pos.xz);
    let nearWater=exp(-max(horizDist-0.6,0.0)*0.16);
    let vertFalloff=exp(-max(abs(pr.y-pos.y)-0.85,0.0)*0.45);
    let shimmer=1.0+0.22*sin(pos.x*2.1+time*2.4+cos(pos.z*2.0-time*2.0)*1.2);
    let tintMix=mix(vec3f(1.0),shallowRgb*2.2+vec3f(0.12),0.52);
    let volHalo=rad*tintMix*(0.28*nearWater*vertFalloff*shimmer*scatterScale*(1.0-fresnel*0.8));
    let surfScatter=rad*mix(shallowRgb,vec3f(1.0),0.18)*(0.065*vertFalloff*(1.0-fresnel)*max(l.y,0.12));
    acc+=spec+volHalo+surfScatter;
  }
  return WaterDynamicLightResult(acc,specAcc);
}
`;
