import { WGSL_FOG_MARCH } from './wgsl-fog-march';
export const WGSL_FOG = /* wgsl */ `
struct Volume{center:vec4f,extent:vec4f,scale:vec4f,tint:vec4f}
struct Params{
 vp:mat4x4f,inverse:mat4x4f,planes:vec4f,sun:vec4f,eye:vec4f,light:vec4f,
 fog:vec4f,height:vec4f,distance:vec4f,phase:vec4f,shadow:vec4f,row:vec4f,
 splits:vec4f,lightVP:array<mat4x4f,4>,volumes:array<Volume,4>,contact:vec4f
}
@group(0) @binding(0) var<uniform> u:Params;
@group(0) @binding(1) var sceneDepth:texture_depth_2d;
@group(0) @binding(2) var surface:texture_2d<f32>;
@group(0) @binding(3) var color:texture_2d<f32>;
@group(0) @binding(4) var halfDepth:texture_2d<f32>;
@group(0) @binding(5) var atlas:texture_depth_2d;
@group(0) @binding(6) var scattering:texture_2d<f32>;
struct Out{@builtin(position) pos:vec4f,@location(0) uv:vec2f}
@vertex fn vs_fog(@builtin(vertex_index) i:u32)->Out{
 let uv=vec2f(f32((i<<1u)&2u),f32(i&2u));
 return Out(vec4f(uv*vec2f(2,-2)+vec2f(-1,1),0,1),uv);
}
fn linear(d:f32)->f32{
 let n=max(u.planes.x,0.001);
 let f=max(u.planes.y,n+0.01);
 return select(2.0*n*f/max(f+n-(2.0*d-1.0)*(f-n),0.0001),mix(n,f,d),u.planes.z>0.5);
}
fn world(uv:vec2f,d:f32)->vec3f{
 let h=u.inverse*vec4f(uv*vec2f(2,-2)+vec2f(-1,1),d,1);
 return h.xyz/max(abs(h.w),1e-5);
}
@fragment fn fs_fog_depth(i:Out)->@location(0) vec2f{
 let size=vec2i(textureDimensions(sceneDepth));
 let grid=max(size/2,vec2i(2));
 let p=vec2i(i.pos.xy);
 let q=(vec2i(p.x,grid.y-1-p.y)*2+1)*size/(grid*2);
 let d=textureLoad(sceneDepth,vec2i(q.x,size.y-1-q.y),0);
 return vec2f(saturate(linear(d)/max(u.planes.y,1.0)),d);
}
${WGSL_FOG_MARCH}
fn blur(p:vec2i,dir:vec2i)->vec4f{
 let z=textureLoad(halfDepth,p,0).r*u.planes.y;
 let invSigma=1.0/max(u.fog.w*u.fog.w*0.22,0.001);
 var acc=textureLoad(scattering,p,0);
 var total=1.0;
 let last=vec2i(textureDimensions(halfDepth))-1;
 for(var j=-3;j<=3;j++){
   if(j==0){continue;}
   let q=clamp(p+dir*j,vec2i(0),last);
   let dz=(textureLoad(halfDepth,q,0).r*u.planes.y-z)/max(z,0.25);
   let w=exp(-dz*dz*invSigma-f32(j*j)*0.19);
   acc+=textureLoad(scattering,q,0)*w;
   total+=w;
 }
 return acc/total;
}
@fragment fn fs_fog_x(i:Out)->@location(0) vec4f{return blur(vec2i(i.pos.xy),vec2i(1,0));}
@fragment fn fs_fog_y(i:Out)->@location(0) vec4f{return blur(vec2i(i.pos.xy),vec2i(0,1));}
fn contact(i:Out,d:f32,z:f32)->vec4f{
 let p=vec2i(i.pos.xy);
 let scene=textureLoad(color,p,0);
 let maxDist=max(u.contact.x,0.1);
 let baseThick=max(u.contact.y,1e-4);
 let scale=baseThick/0.14;
 if(u.sun.w<=0.0||d>=0.9998||z>maxDist){return scene;}
 let xy=textureLoad(surface,p,0).rg*2.0-1.0;
 let nz=1.0-abs(xy.x)-abs(xy.y);
 let t=saturate(-nz);
 let n=normalize(vec3f(xy+select(vec2f(t),vec2f(-t),xy>=vec2f(0)),nz));
 let l=normalize(u.sun.xyz);
 let facing=dot(n,l);
 if(facing<=0.06){return scene;}
 let origin=world(i.uv,d)+vec3f(0,0.022*scale,0)+n*(0.015*scale);
 let thickness=baseThick+z*0.006;
 let minDiff=0.014*scale;
 let softDiff=0.04*scale;
 var occ=0.0;
 for(var j=1;j<=10;j++){
   let clip=u.vp*vec4f(origin+l*(u.planes.w/10.0*f32(j)),1);
   if(clip.w<=0.001){continue;}
   let ndc=clip.xyz/clip.w;
   let uv=ndc.xy*vec2f(0.5,-0.5)+0.5;
   if(any(uv<vec2f(0.005))||any(uv>vec2f(0.995))){break;}
   let raw=textureLoad(sceneDepth,vec2i(uv*vec2f(textureDimensions(sceneDepth))),0);
   if(raw>=0.9998){continue;}
   let diff=linear(ndc.z)-linear(raw);
   if(diff>minDiff&&diff<thickness){
     let soft=smoothstep(minDiff,softDiff,diff)*(1.0-smoothstep(thickness*0.55,thickness,diff));
     occ=max(occ,(1.0-f32(j)/11.0)*soft);
   }
 }
 let fade=(1.0-smoothstep(maxDist*(24.0/42.0),maxDist,z))*smoothstep(0.06,0.28,facing);
 return vec4f(scene.rgb*(1.0-saturate(occ*fade)*u.sun.w),scene.a);
}
@fragment fn fs_contact(i:Out)->@location(0) vec4f{
 let d=textureLoad(sceneDepth,vec2i(i.pos.xy),0);
 return contact(i,d,linear(d));
}
@fragment fn fs_fog_composite(i:Out)->@location(0) vec4f{
 let d=textureLoad(sceneDepth,vec2i(i.pos.xy),0);
 let z=linear(d);
 let scene=contact(i,d,z);
 let size=vec2f(textureDimensions(halfDepth));
 let uv=clamp(i.uv,0.5/size,1.0-0.5/size);
 var sum=vec4f(0);
 var total=0.0;
 for(var j=0;j<4;j++){
   let offset=vec2f(f32(j%2),f32(j/2))-0.5;
   let q=vec2i(clamp(uv+offset/size,vec2f(0.001),vec2f(0.999))*size);
   let diff=abs(textureLoad(halfDepth,q,0).r*u.planes.y-z);
   let weight=1.0/(0.015+diff/max(z,0.25));
   sum+=textureLoad(scattering,q,0)*weight;
   total+=weight;
 }
 let vol=sum/total;
 if(u.shadow.w>0.5){return vec4f(vol.rgb,1);}
 return vec4f(max(scene.rgb*saturate(vol.a)+vol.rgb,vec3f(0)),scene.a);
}
`;
