export const WGSL_PARALLAX = /* wgsl */ `
@group(0) @binding(17) var heightMap:texture_2d<f32>;
@group(0) @binding(18) var heightSampler:sampler;
struct MeshHit {uv:vec2f,normal:vec3f,shadow:f32,ao:f32,height:f32,wet:f32}
fn reliefHeight(p:vec2f,dx:vec2f,dy:vec2f)->f32{
 return textureSampleGrad(heightMap,heightSampler,p,dx,dy).r;
}
fn meshHit(i:VertexOut,n:vec3f)->MeshHit{
 let wet=puddleMask(i.world,n.y,u.tiles.x,u.tiles.y);
 var hit=MeshHit(i.uv,n,1,1,1,wet);
 if((u32(u.transition.w)&2u)==0u || u.tiles.z>0.001){return hit;}
 let frame=cotangentFrame(n,dpdx(i.world),-dpdy(i.world),dpdx(i.uv),-dpdy(i.uv));
 let origin=i.uv*u.parallax.x;
 let dx=dpdx(origin);
 let dy=dpdy(origin);
 if(all(frame[0]==vec3f(0)) && all(frame[1]==vec3f(0))){return hit;}
 let eye=normalize(u.camera.xyz-i.world)*frame;
 let fill=mix(1.0,0.22,smoothstep(0.35,0.85,wet));
 let depth=u.parallax.y*fill;
 let strength=saturate(depth/0.032);
 let layers=floor(mix(clamp(u.parallax.z,4.0,32.0),max(6.0,u.parallax.z*0.45),clamp(abs(eye.z),0.28,1.0))+0.5);
 let dz=1.0/max(layers,1.0);
 let stepUv=eye.xy/max(eye.z,0.34)*depth*dz;
 // Track a bracket in (UV, layer depth) and the sampled depth at each endpoint.
 var b=vec3f(origin,0);
 var db=1.0-reliefHeight(origin,dx,dy);
 var a=b;
 var da=db;
 for(var k=0;k<32;k++){
  if(b.z>=db || f32(k)>=layers){break;}
  a=b;
  da=db;
  b+=vec3f(-stepUv,dz);
  db=1.0-reliefHeight(b.xy,dx,dy);
 }
 if(b.z>0.0 && b.z>=db){
  for(var k=0;k<4;k++){
   let mid=0.5*(a+b);
   let d=1.0-reliefHeight(mid.xy,dx,dy);
   if(mid.z>=d){b=mid;db=d;}else{a=mid;da=d;}
  }
  let weight=saturate((db-b.z)/min((db-b.z)-(da-a.z),-1e-5));
  b=mix(b,a,weight);
  db=mix(db,da,weight);
 }
 let p=b.xy;
 hit.height=saturate(1.0-db);
 if(u.detail.z>0.5){
  let shifted=i.uv+(p-origin)/max(u.parallax.x,0.0001);
  hit.uv=select(shifted,clamp(shifted,vec2f(0.001),vec2f(0.999)),u.parallax.x>1.01);
 }
 if(u.detail.y>0.001){
  let t=1.0/vec2f(textureDimensions(heightMap));
  let x=vec2f(t.x,0);
  let y=vec2f(0,t.y);
  let gain=u.detail.y*fill;
  let du=(reliefHeight(p+x,dx,dy)-reliefHeight(p-x,dx,dy))*gain;
  let dv=(reliefHeight(p+y,dx,dy)-reliefHeight(p-y,dx,dy))*gain;
  hit.normal=normalize(n-frame[0]*du-frame[1]*dv);
 }
 hit.ao=mix(1.0-u.detail.x*strength,1.0,smoothstep(0.08,0.72,hit.height));
 let sun=normalize(u.sun.xyz)*frame;
 if(u.parallax.w>0.001 && sun.z>0.04){
  let ray=sun.xy/max(sun.z,0.28)*depth;
  var occ=0.0;
  for(var k=1;k<=6;k++){
   let f=f32(k)/6.0;
   let h=reliefHeight(p+ray*f,dx,dy);
   occ=max(occ,(h-(hit.height+f*0.92))*(1.25-f*0.45)*3.2);
  }
  hit.shadow=1.0-saturate(occ)*u.parallax.w*strength;
 }
 return hit;
}
`;
