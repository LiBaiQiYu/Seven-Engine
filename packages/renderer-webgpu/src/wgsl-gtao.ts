/** ADR-0025. March in GL's bottom-left UV grid and flip only at texture loads. */
export const WGSL_GTAO = /* wgsl */ `
struct Params{
  view:mat4x4f,inverseProjection:mat4x4f,
  planes:vec4f,scale:vec4f,settings:vec4f,options:vec4f,
}
@group(0) @binding(0) var<uniform> u:Params;
@group(0) @binding(1) var depth:texture_depth_2d;
@group(0) @binding(2) var surface:texture_2d<f32>;
@group(0) @binding(3) var aoMap:texture_2d<f32>;
@group(0) @binding(4) var linearSampler:sampler;
@group(0) @binding(5) var color:texture_2d<f32>;
struct Out{@builtin(position) pos:vec4f,@location(0) uv:vec2f}
@vertex fn vs_ao(@builtin(vertex_index) i:u32)->Out{
  let uv=vec2f(f32((i<<1u)&2u),f32(i&2u));
  return Out(vec4f(uv*vec2f(2,-2)+vec2f(-1,1),0,1),uv);
}
fn depthNorm(d:f32)->f32{
  let n=max(u.planes.x,0.001);
  let f=max(u.planes.y,n+0.01);
  let z=select(2.0*n*f/max(f+n-(2.0*d-1.0)*(f-n),0.0001),mix(n,f,d),u.planes.z>0.5);
  return saturate(z/max(u.planes.y,1.0));
}
fn viewPos(uv:vec2f,d:f32)->vec3f{
  let p=u.inverseProjection*vec4f(uv*2.0-1.0,d,1);
  return p.xyz/max(p.w,1e-5);
}
fn viewNormal(oct:vec2f)->vec3f{
  let p=oct*2.0-1.0;
  let z=1.0-abs(p.x)-abs(p.y);
  let t=saturate(-z);
  let n=vec3f(p+select(vec2f(t),vec2f(-t),p>=vec2f(0)),z);
  return normalize((u.view*vec4f(n,0)).xyz);
}
fn flip(p:vec2i,size:vec2i)->vec2i{return vec2i(p.x,size.y-1-p.y);}
@fragment fn fs_gtao(i:Out)->@location(0) vec2f{
  let size=vec2i(textureDimensions(depth));
  let pixel=vec2f(i.pos.x,u.scale.z-i.pos.y);
  let coord=min(vec2i(pixel)*2,size-1);
  let center=flip(coord,size);
  let d=textureLoad(depth,center,0);
  if(d>=0.9998){return vec2f(1);}
  let uv=(vec2f(coord)+0.5)/vec2f(size);
  let origin=viewPos(uv,d);
  let n=viewNormal(textureLoad(surface,center,0).xy);
  let radius=u.settings.x;
  let projected=radius/select(max(-origin.z,0.25),1.0,u.planes.z>0.5)*u.scale.xy;
  let span=min(max(projected,3.0/vec2f(size)),vec2f(0.14));
  let seed=pixel+u.planes.w*vec2f(17,31);
  let ign=fract(52.9829189*fract(dot(seed,vec2f(0.06711056,0.00583715))));
  let jitter=fract(ign*7.31+0.25);
  let steps=clamp(i32(u.settings.w),2,5);
  var occ=0.0;
  for(var dir=0;dir<4;dir++){
    let angle=(f32(dir)+ign)*0.78539816;
    let axis=vec2f(cos(angle),sin(angle));
    for(var side=-1;side<=1;side+=2){
      var horizon=0.0;
      for(var step=1;step<=steps;step++){
        let f=(f32(step)-0.5+jitter*0.45)/f32(steps);
        let q=uv+axis*f32(side)*(span*(f*f*0.72+f*0.28));
        if(any(q<=vec2f(0.002))||any(q>=vec2f(0.998))){continue;}
        let z=textureLoad(depth,flip(vec2i(q*vec2f(size)),size),0);
        if(z>=0.9998){continue;}
        let delta=viewPos(q,z)-origin;
        let distSq=dot(delta,delta);
        if(distSq<1e-5){continue;}
        let dist=sqrt(distSq);
        let attenuation=1.0-smoothstep(radius*0.45,radius*1.08,dist);
        if(attenuation<=0.001){continue;}
        let elevation=dot(delta,n)/dist-u.settings.z;
        horizon=max(horizon,saturate(elevation/max(1.0-u.settings.z,0.2))*attenuation);
      }
      occ+=horizon;
    }
  }
  let ao=clamp(pow(clamp(1.0-occ*0.125*u.settings.y,0.05,1.0),1.3),0.05,1.0);
  return vec2f(ao,depthNorm(d));
}
fn sampleAo(uv:vec2f)->vec2f{
  return textureSampleLevel(aoMap,linearSampler,clamp(uv,vec2f(0.001),vec2f(0.999)),0).rg;
}
fn blur(uv:vec2f,axis:vec2f)->vec2f{
  let c=textureSampleLevel(aoMap,linearSampler,uv,0).rg;
  if(c.y>=0.999){return vec2f(1,c.y);}
  let dir=axis/vec2f(textureDimensions(aoMap));
  var acc=c.x*0.32;
  var total=0.32;
  for(var j=-2;j<=2;j++){
    if(j==0){continue;}
    let tap=sampleAo(uv+dir*f32(j));
    let w=select(0.12,0.22,abs(j)==1)*exp(-abs(tap.y-c.y)*u.options.x*0.075);
    acc+=tap.x*w;
    total+=w;
  }
  return vec2f(acc/total,c.y);
}
@fragment fn fs_ao_x(i:Out)->@location(0) vec2f{return blur(i.uv,vec2f(1,0));}
@fragment fn fs_ao_y(i:Out)->@location(0) vec2f{return blur(i.uv,vec2f(0,1));}
@fragment fn fs_ao_composite(i:Out)->@location(0) vec4f{
  let scene=textureSampleLevel(color,linearSampler,i.uv,0);
  let d=textureLoad(depth,vec2i(i.pos.xy),0);
  if(d>=0.9998){return select(scene,vec4f(1),u.options.z>0.5);}
  let z=depthNorm(d);
  let texel=1.0/vec2f(textureDimensions(aoMap));
  var acc=0.0;
  var total=0.0;
  for(var j=0;j<4;j++){
    let offset=vec2f(f32(j%2),f32(j/2))-0.5;
    let tap=sampleAo(i.uv+offset*texel);
    let w=exp(-abs(tap.y-z)*u.options.x*0.085)+1e-4;
    acc+=tap.x*w;
    total+=w;
  }
  let ao=clamp(acc/total,0.05,1.0);
  if(u.options.z>0.5){return vec4f(vec3f(ao),1);}
  let luma=dot(scene.rgb,vec3f(0.2126,0.7152,0.0722));
  var factor=vec3f(ao);
  if(u.options.y>0.5){
    let tint=clamp(scene.rgb/max(luma+0.15,0.25)*0.55,vec3f(0.04),vec3f(0.92));
    let a=2.0404*tint-0.3324;
    let b= -4.7951*tint+0.6417;
    let c=2.7552*tint+0.6903;
    factor=max(factor,((ao*a+b)*ao+c)*ao);
  }
  return vec4f(scene.rgb*mix(factor,vec3f(1),smoothstep(0.95,2.35,luma)),scene.a);
}
`;
